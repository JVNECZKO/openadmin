import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptPushPayload } from '../src/webpush.mjs';

function hkdf(salt, ikm, info, length) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  let previous = Buffer.alloc(0); const chunks = [];
  for (let i = 1; Buffer.concat(chunks).length < length; i++) {
    previous = crypto.createHmac('sha256', prk).update(Buffer.concat([previous, info, Buffer.from([i])])).digest();
    chunks.push(previous);
  }
  return Buffer.concat(chunks).subarray(0, length);
}

test('Web Push payload uses aes128gcm with a derivable key', () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const uaPublic = ua.getPublicKey().toString('base64url');
  const authSecret = crypto.randomBytes(16).toString('base64url');
  const body = encryptPushPayload({ uaPublic, authSecret, payload: { title: 'Test', body: 'Hello' } });
  assert.equal(body.length > 100, true);
  const salt = body.subarray(0, 16);
  const keyLength = body.readUInt8(20);
  assert.equal(keyLength, 65);
  const ephemeralPublic = body.subarray(21, 21 + 65);
  const ciphertext = body.subarray(21 + 65);
  const shared = ua.computeSecret(ephemeralPublic);
  const ikm = hkdf(Buffer.from(authSecret, 'base64url'), shared, Buffer.concat([Buffer.from('WebPush: info\0'), Buffer.from(uaPublic, 'base64url'), ephemeralPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
  assert.equal(plaintext[plaintext.length - 1], 2);
  const json = plaintext.subarray(0, -1).toString('utf8');
  assert.equal(JSON.parse(json).title, 'Test');
});
