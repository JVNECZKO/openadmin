// Web Push (VAPID + aes128gcm) without third-party dependencies.
import crypto from 'node:crypto';
import { all, get, run, nowIso, setting, setSetting } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';
import { safeFetch } from './outbound.mjs';

const VAPID_KEY = 'webpush_vapid';
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function ensureVapid() {
  try {
    const stored = JSON.parse(setting(VAPID_KEY, '') || 'null');
    if (stored?.public && stored?.private) return stored;
  } catch { /* generate */ }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const raw = publicKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(raw.x, 'base64url'), Buffer.from(raw.y, 'base64url')]);
  const priv = privateKey.export({ format: 'jwk' }).d;
  const keys = { public: b64url(pub), private: encryptSecret(priv) };
  setSetting(VAPID_KEY, JSON.stringify(keys));
  return keys;
}

export function vapidPublicKey() { return ensureVapid().public; }

export function subscribePush(userId, subscription = {}, userAgent = '') {
  const endpoint = String(subscription.endpoint || '');
  const p256dh = String(subscription.keys?.p256dh || '');
  const auth = String(subscription.keys?.auth || '');
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) return { ok: false, error: 'Nieprawidłowa subskrypcja push' };
  try {
    if (Buffer.from(p256dh, 'base64url').length !== 65) return { ok: false, error: 'Nieprawidłowy klucz p256dh' };
    if (Buffer.from(auth, 'base64url').length < 16) return { ok: false, error: 'Nieprawidłowy auth secret' };
  } catch { return { ok: false, error: 'Nieprawidłowe klucze subskrypcji' }; }
  run(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth,user_agent,created_at,last_seen)
       VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, last_seen=excluded.last_seen`,
    Number(userId), endpoint, p256dh, auth, String(userAgent || '').slice(0, 300), nowIso(), nowIso());
  return { ok: true };
}

export function unsubscribePush(userId, endpoint) {
  run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', Number(userId), String(endpoint || ''));
  return { ok: true };
}

export function pushSubscriptions(userId) {
  return all('SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY id', Number(userId));
}

function hkdf(salt, ikm, info, length) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const chunks = [];
  let previous = Buffer.alloc(0);
  for (let i = 1; Buffer.concat(chunks).length < length; i++) {
    previous = crypto.createHmac('sha256', prk).update(Buffer.concat([previous, info, Buffer.from([i])])).digest();
    chunks.push(previous);
  }
  return Buffer.concat(chunks).subarray(0, length);
}

function derToJose(signature) {
  let offset = 0;
  if (signature[offset++] !== 0x30) throw new Error('invalid DER signature');
  const total = signature[offset++];
  if (total & 0x80) offset += total & 0x7f;
  if (signature[offset++] !== 0x02) throw new Error('invalid DER signature');
  const rlen = signature[offset++];
  let r = signature.subarray(offset, offset + rlen); offset += rlen;
  if (signature[offset++] !== 0x02) throw new Error('invalid DER signature');
  const slen = signature[offset++];
  let s = signature.subarray(offset, offset + slen);
  r = r.length > 32 ? r.subarray(r.length - 32) : Buffer.concat([Buffer.alloc(32 - r.length), r]);
  s = s.length > 32 ? s.subarray(s.length - 32) : Buffer.concat([Buffer.alloc(32 - s.length), s]);
  return Buffer.concat([r, s]);
}

function vapidJwt(endpoint, keys) {
  const audience = new URL(endpoint).origin;
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64url(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: `mailto:postmaster@${setting('server_name', 'localhost')}` }));
  const signing = `${header}.${payload}`;
  const privateKey = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: decryptSecret(keys.private), x: Buffer.from(keys.public, 'base64url').subarray(1, 33).toString('base64url'), y: Buffer.from(keys.public, 'base64url').subarray(33).toString('base64url') }, format: 'jwk' });
  return `${signing}.${vapidJwtSignature(signing, privateKey)}`;
}

function vapidJwtSignature(signing, privateKey) {
  return b64url(derToJose(crypto.sign('sha256', Buffer.from(signing), privateKey)));
}

/** Encrypt one aes128gcm Web Push payload (RFC 8291/8188). */
export function encryptPushPayload({ uaPublic, authSecret, payload, padding = 0 }) {
  const ua = Buffer.from(uaPublic, 'base64url');
  const auth = Buffer.from(authSecret, 'base64url');
  if (ua.length !== 65 || auth.length < 16) throw new Error('Invalid subscription keys');
  const ephemeral = crypto.createECDH('prime256v1');
  ephemeral.generateKeys();
  const asPublic = ephemeral.getPublicKey();
  const shared = ephemeral.computeSecret(ua);
  const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPublic]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const plaintext = Buffer.concat([Buffer.from(JSON.stringify(payload)), Buffer.from([2]), Buffer.alloc(Math.max(0, Number(padding) || 0))]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096, 0);
  header.writeUInt8(asPublic.length, 4);
  return Buffer.concat([salt, header, asPublic, ciphertext]);
}

export const PUSH_EVENTS = ['security', 'billing', 'backup', 'dns', 'ssl', 'quota', 'system', 'general'];

export function pushPreferences(userId) {
  try {
    const raw = JSON.parse(setting(`push_pref:${userId}`, '') || '{}') || {};
    const events = {};
    for (const event of PUSH_EVENTS) events[event] = raw.events?.[event] !== false;
    return { criticalOnly: raw.criticalOnly !== false, events };
  } catch { return { criticalOnly: true, events: Object.fromEntries(PUSH_EVENTS.map((event) => [event, true])) }; }
}

export function shouldPush(userId, level, event = 'general') {
  if (!pushSubscriptions(userId).length) return false;
  const prefs = pushPreferences(userId);
  if (prefs.events?.[event] === false) return false;
  if (['warn', 'danger'].includes(String(level))) return true;
  return prefs.criticalOnly === false;
}

export function savePushPreferences(userId, input = {}) {
  const criticalOnly = input.criticalOnly !== false && input.criticalOnly !== '0';
  const events = {};
  for (const event of PUSH_EVENTS) events[event] = input.events?.[event] !== false;
  setSetting(`push_pref:${userId}`, JSON.stringify({ criticalOnly, events }));
  return { ok: true, criticalOnly, events };
}

export async function sendPushToUser(userId, payload, { fetchImpl = safeFetch } = {}) {
  const subscriptions = pushSubscriptions(userId);
  if (!subscriptions.length) return { ok: true, sent: 0 };
  const keys = ensureVapid();
  let sent = 0; const errors = [];
  for (const subscription of subscriptions) {
    try {
      const body = encryptPushPayload({ uaPublic: subscription.p256dh, authSecret: subscription.auth, payload });
      const jwt = vapidJwt(subscription.endpoint, keys);
      const response = await fetchImpl(subscription.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          TTL: '3600',
          Authorization: `vapid t=${jwt}, k=${keys.public}`,
        },
        body,
        maxBytes: 4096,
        timeoutMs: 10000,
      });
      if (response.ok) sent++;
      else if ([404, 410].includes(response.status)) run('DELETE FROM push_subscriptions WHERE id = ?', subscription.id);
      else errors.push(`HTTP ${response.status}`);
    } catch (error) { errors.push(error.message); }
  }
  return { ok: errors.length === 0, sent, errors };
}
