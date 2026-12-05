// OpenID Connect login for panel users (authorization code + PKCE + nonce).
import crypto from 'node:crypto';
import { get, run, nowIso, setting, setSetting, audit } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';
import { TEAM_ROLES } from './team.mjs';
import { safeFetch } from './outbound.mjs';

const KEY = 'oidc_config';
const STATES = `CREATE TABLE IF NOT EXISTS oidc_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  redirect TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)`;

export function oidcConfig() {
  let raw = {};
  try { raw = JSON.parse(setting(KEY, '') || '{}') || {}; } catch { raw = {}; }
  return {
    enabled: !!raw.enabled,
    issuer: String(raw.issuer || '').replace(/\/+$/, ''),
    client_id: String(raw.client_id || ''),
    redirect_uri: String(raw.redirect_uri || ''),
    secret_set: !!raw.secret,
    role_claim: String(raw.role_claim || 'groups'),
    role_map: String(raw.role_map || ''),
  };
}

export function saveOidcConfig(input = {}, actor = 'admin') {
  const current = (() => { try { return JSON.parse(setting(KEY, '') || '{}') || {}; } catch { return {}; } })();
  const enabled = !!input.enabled;
  const issuer = String(input.issuer || '').trim().replace(/\/+$/, '');
  const clientId = String(input.client_id || '').trim();
  const redirectUri = String(input.redirect_uri || '').trim();
  if (enabled && (!/^https:\/\//.test(issuer) || !clientId || !/^https?:\/\//.test(redirectUri))) return { ok: false, error: 'Włączone SSO wymaga HTTPS issuera, Client ID i redirect URI' };
  const secret = String(input.secret || '').trim() ? encryptSecret(String(input.secret).trim()) : current.secret;
  if (enabled && !secret) return { ok: false, error: 'Dodaj Client Secret przed włączeniem SSO' };
  const roleClaim = String(input.role_claim || current.role_claim || 'groups').trim().slice(0, 80);
  const roleMapRaw = String(input.role_map ?? current.role_map ?? '').trim();
  if (roleMapRaw) { try { const parsed = JSON.parse(roleMapRaw); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); for (const role of Object.values(parsed)) if (!TEAM_ROLES[role]) throw new Error(); } catch { return { ok: false, error: 'Mapa ról musi być JSON {grupa: rola_zespołu}' }; } }
  setSetting(KEY, JSON.stringify({ enabled, issuer, client_id: clientId, redirect_uri: redirectUri, secret, role_claim: roleClaim, role_map: roleMapRaw }));
  try { audit(actor, 'admin', 'oidc.configure', issuer || 'disabled', ''); } catch { /* best effort */ }
  return { ok: true };
}

function secret() {
  try { return decryptSecret(JSON.parse(setting(KEY, '') || '{}').secret || '') || ''; } catch { return ''; }
}

function json(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text().then((text) => JSON.parse(text));
}

export async function discover() {
  const config = oidcConfig();
  if (!config.issuer) throw new Error('Brak issuera OIDC');
  const response = await safeFetch(`${config.issuer}/.well-known/openid-configuration`, { timeoutMs: 10000, maxBytes: 512 * 1024 });
  const doc = await json(response);
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new Error('Niepełna konfiguracja OIDC');
  return doc;
}

function b64url(value) { return Buffer.from(value).toString('base64url'); }

export function startOidcLogin({ returnTo = '/', origin = '' } = {}) {
  const config = oidcConfig();
  if (!config.enabled) return null;
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  run('CREATE TABLE IF NOT EXISTS oidc_states (state TEXT PRIMARY KEY, nonce TEXT NOT NULL, verifier TEXT NOT NULL, redirect TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)');
  run('INSERT INTO oidc_states(state,nonce,verifier,redirect,created_at,expires_at) VALUES(?,?,?,?,?,?)', state, nonce, verifier, String(returnTo || '/'), nowIso(), new Date(Date.now() + 10 * 60000).toISOString());
  return { state, nonce, verifier, challenge, redirect_uri: config.redirect_uri || `${origin}/login/oidc/callback`, config };
}

export async function authorizationUrl({ returnTo = '/', origin = '' } = {}) {
  const config = oidcConfig();
  const started = startOidcLogin({ returnTo, origin });
  if (!started) return null;
  const doc = await discover();
  const url = new URL(doc.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.client_id);
  url.searchParams.set('redirect_uri', started.redirect_uri);
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', started.state);
  url.searchParams.set('nonce', started.nonce);
  url.searchParams.set('code_challenge', started.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

function derToJose(signature) {
  let offset = 0;
  if (signature[offset++] !== 0x30) throw new Error('invalid signature');
  const total = signature[offset++]; if (total & 0x80) offset += total & 0x7f;
  if (signature[offset++] !== 0x02) throw new Error('invalid signature');
  const rlen = signature[offset++]; let r = signature.subarray(offset, offset + rlen); offset += rlen;
  if (signature[offset++] !== 0x02) throw new Error('invalid signature');
  const slen = signature[offset++]; let s = signature.subarray(offset, offset + slen);
  r = r.length > 32 ? r.subarray(-32) : Buffer.concat([Buffer.alloc(32 - r.length), r]);
  s = s.length > 32 ? s.subarray(-32) : Buffer.concat([Buffer.alloc(32 - s.length), s]);
  return Buffer.concat([r, s]);
}

export async function verifyIdToken(idToken, { nonce, config, doc, fetchImpl = safeFetch } = {}) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Nieprawidłowy ID token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  if (!['RS256', 'ES256'].includes(header.alg)) throw new Error('Nieobsługiwany algorytm ID tokenu');
  const jwks = await fetchImpl(doc.jwks_uri, { timeoutMs: 10000, maxBytes: 1024 * 1024 }).then(json);
  const jwk = (jwks.keys || []).find((key) => key.kid === header.kid) || (jwks.keys || []).find((key) => key.kty === 'RSA');
  if (!jwk) throw new Error('Brak klucza JWKS dla tokenu');
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const signing = `${parts[0]}.${parts[1]}`;
  let ok = false;
  if (header.alg === 'RS256') ok = crypto.verify('RSA-SHA256', Buffer.from(signing), publicKey, Buffer.from(parts[2], 'base64url'));
  else {
    const raw = derToJose(Buffer.from(parts[2], 'base64url'));
    ok = crypto.verify('sha256', Buffer.from(signing), { key: publicKey, dsaEncoding: 'ieee-p1363' }, raw);
  }
  if (!ok) throw new Error('Podpis ID tokenu jest nieprawidłowy');
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  if (claims.iss !== config.issuer) throw new Error('Nieprawidłowy issuer ID tokenu');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(config.client_id)) throw new Error('Nieprawidłowy audience ID tokenu');
  if (Number(claims.exp) * 1000 <= Date.now()) throw new Error('ID token wygasł');
  if (claims.nonce !== nonce) throw new Error('Nieprawidłowy nonce ID tokenu');
  if (claims.email_verified !== true && claims.email_verified !== 'true') throw new Error('E-mail w IdP nie jest zweryfikowany');
  return claims;
}

export function mapOidcRole(claims, roleMap, claim = 'groups') {
  let mapping = {};
  try { mapping = typeof roleMap === 'string' ? JSON.parse(roleMap || '{}') : (roleMap || {}); } catch { return null; }
  const values = Array.isArray(claims?.[claim]) ? claims[claim] : [claims?.[claim]];
  for (const value of values) {
    const role = mapping[String(value)];
    if (role && TEAM_ROLES[role]) return { role, group: String(value) };
  }
  return null;
}

export async function completeOidcLogin({ code, state }) {
  const config = oidcConfig();
  if (!config.enabled) return { ok: false, error: 'SSO jest wyłączone' };
  run('CREATE TABLE IF NOT EXISTS oidc_states (state TEXT PRIMARY KEY, nonce TEXT NOT NULL, verifier TEXT NOT NULL, redirect TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)');
  const row = get('SELECT * FROM oidc_states WHERE state = ?', String(state || ''));
  if (!row || new Date(row.expires_at) <= new Date()) return { ok: false, error: 'Sesja logowania SSO wygasła' };
  run('DELETE FROM oidc_states WHERE state = ?', row.state);
  if (!code) return { ok: false, error: 'Brak kodu autoryzacyjnego' };
  const doc = await discover();
  const body = new URLSearchParams({ grant_type: 'authorization_code', code: String(code), redirect_uri: config.redirect_uri, client_id: config.client_id, client_secret: secret(), code_verifier: row.verifier });
  const tokenResponse = await safeFetch(doc.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), timeoutMs: 15000, maxBytes: 1024 * 1024 });
  const tokens = await json(tokenResponse);
  if (!tokens.id_token) return { ok: false, error: 'IdP nie zwrócił ID tokenu' };
  const claims = await verifyIdToken(tokens.id_token, { nonce: row.nonce, config, doc });
  const email = String(claims.email || '').trim().toLowerCase();
  if (!email) return { ok: false, error: 'IdP nie zwrócił adresu e-mail' };
  const user = get('SELECT * FROM users WHERE lower(email) = ?', email);
  if (!user) return { ok: false, error: 'Ten e-mail nie jest przypisany do konta panelu' };
  if (user.suspended) return { ok: false, error: 'Konto jest zawieszone' };
  let role = null;
  if (user.team_owner && config.role_map) {
    role = mapOidcRole(claims, config.role_map, config.role_claim);
    if (role && TEAM_ROLES[role.role]) {
      run('UPDATE users SET team_role = ?, team_permissions = ? WHERE id = ?', role.role, JSON.stringify(TEAM_ROLES[role.role].permissions), user.id);
      user.team_role = role.role;
      user.team_permissions = JSON.stringify(TEAM_ROLES[role.role].permissions);
      try { const { audit } = await import('./db.mjs'); audit(user.username, user.level, 'oidc.role.sync', `${role.role} (${role.group})`, ''); } catch { /* best effort */ }
    }
  }
  return { ok: true, user, redirect: row.redirect || '/', role, claims: { sub: claims.sub, email, iss: claims.iss } };
}
