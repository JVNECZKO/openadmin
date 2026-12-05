import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyIdToken } from '../src/oidc.mjs';

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function token({ key, kid, claims }) {
  const header = b64({ typ: 'JWT', alg: 'RS256', kid });
  const payload = b64(claims);
  const signing = `${header}.${payload}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signing), key).toString('base64url');
  return `${signing}.${signature}`;
}

test('OIDC ID token verifies signature, nonce and verified e-mail', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const config = { issuer: 'https://idp.test', client_id: 'client' };
  const doc = { jwks_uri: 'https://idp.test/jwks' };
  const future = Math.floor(Date.now() / 1000) + 300;
  const valid = token({ key: privateKey, kid: 'k1', claims: { iss: config.issuer, aud: 'client', exp: future, nonce: 'n1', email: 'user@example.com', email_verified: true } });
  const fetchImpl = async () => ({ ok: true, text: async () => JSON.stringify({ keys: [jwk] }) });
  const claims = await verifyIdToken(valid, { nonce: 'n1', config, doc, fetchImpl });
  assert.equal(claims.email, 'user@example.com');
  const missingVerification = token({ key: privateKey, kid: 'k1', claims: { iss: config.issuer, aud: 'client', exp: future, nonce: 'n1', email: 'user@example.com' } });
  await assert.rejects(() => verifyIdToken(missingVerification, { nonce: 'n1', config, doc, fetchImpl }), /zweryfikowany/);
  const wrongAudience = token({ key: privateKey, kid: 'k1', claims: { iss: config.issuer, aud: 'other', exp: future, nonce: 'n1', email: 'user@example.com', email_verified: true } });
  await assert.rejects(() => verifyIdToken(wrongAudience, { nonce: 'n1', config, doc, fetchImpl }), /audience/);
});
