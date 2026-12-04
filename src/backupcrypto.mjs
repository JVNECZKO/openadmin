// Streaming AES-256-GCM envelope for backup uploads.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { setting, setSetting } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';

const MAGIC = Buffer.from('OAENC001');
export const ENCRYPTION_SUFFIX = '.oaenc';

export function isEncryptedFile(file) {
  try {
    const fd = fs.openSync(file, 'r'); const head = Buffer.alloc(8); fs.readSync(fd, head, 0, 8, 0); fs.closeSync(fd);
    return head.equals(MAGIC);
  } catch { return false; }
}

export function encryptBackupFile(input, output, passphrase) {
  const phrase = String(passphrase || '');
  if (phrase.length < 12) throw new Error('Passphrase must be at least 12 characters');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(phrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const out = fs.openSync(output, 'w', 0o600);
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const emit = (chunk) => { hash.update(chunk); bytes += chunk.length; fs.writeSync(out, chunk); };
  try {
    emit(MAGIC); emit(salt); emit(iv);
    const fd = fs.openSync(input, 'r');
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let read;
      while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) emit(cipher.update(buffer.subarray(0, read)));
    } finally { fs.closeSync(fd); }
    emit(cipher.final()); emit(cipher.getAuthTag());
  } finally { fs.closeSync(out); }
  return { ok: true, path: output, sha256: hash.digest('hex'), bytes };
}

export function decryptBackupFile(input, output, passphrase) {
  const data = fs.readFileSync(input);
  if (data.length < 8 + 16 + 12 + 16 || !data.subarray(0, 8).equals(MAGIC)) throw new Error('Not an OpenAdmin encrypted backup');
  const salt = data.subarray(8, 24); const iv = data.subarray(24, 36); const tag = data.subarray(data.length - 16); const ciphertext = data.subarray(36, -16);
  const key = crypto.scryptSync(String(passphrase || ''), salt, 32, { N: 16384, r: 8, p: 1 });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv); decipher.setAuthTag(tag);
  fs.writeFileSync(output, Buffer.concat([decipher.update(ciphertext), decipher.final()]), { mode: 0o600 });
  return { ok: true, path: output };
}


export function backupEncryption(username) {
  try {
    const raw = JSON.parse(setting(`backup_encryption:${username}`, '') || '{}') || {};
    return { enabled: !!raw.enabled, passphrase_set: !!raw.passphrase, passphrase: decryptSecret(raw.passphrase || '') || '' };
  } catch { return { enabled: false, passphrase_set: false, passphrase: '' }; }
}

export function saveBackupEncryption(username, input = {}) {
  const existing = backupEncryption(username);
  const incoming = String(input.passphrase || '');
  if (incoming && incoming.length < 12) return { ok: false, error: 'Passphrase musi mieć co najmniej 12 znaków' };
  const stored = incoming ? encryptSecret(incoming) : (() => { try { return JSON.parse(setting(`backup_encryption:${username}`, '') || '{}').passphrase; } catch { return ''; } })();
  if (input.enabled && !stored) return { ok: false, error: 'Podaj passphrase przed włączeniem szyfrowania' };
  setSetting(`backup_encryption:${username}`, JSON.stringify({ enabled: !!input.enabled, passphrase: stored }));
  return { ok: true, enabled: !!input.enabled, passphrase_set: !!stored };
}

export function encryptForUpload(file, username) {
  const config = backupEncryption(username);
  if (!config.enabled || !config.passphrase) return null;
  const output = `${file}${ENCRYPTION_SUFFIX}`;
  return encryptBackupFile(file, output, config.passphrase);
}
