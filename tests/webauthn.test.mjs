import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyRegistration, verifyAssertion } from '../src/webauthn.mjs';

function head(major, length) {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  if (length < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(length, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(length, 1); return b;
}
function cbor(value) {
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') { const b = Buffer.from(value); return Buffer.concat([head(3, b.length), b]); }
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)]);
  if (value && typeof value === 'object') return Buffer.concat([head(5, Object.keys(value).length), ...Object.entries(value).flatMap(([k, v]) => [cbor(/^-?\d+$/.test(k) ? Number(k) : k), cbor(v)])]);
  throw new Error('unsupported');
}
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const rpId = 'panel.example.test';
const origin = `https://${rpId}`;
const challenge = crypto.randomBytes(24).toString('base64url');
const credId = crypto.randomBytes(32);

function makeCredential() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = cbor({ 1: 2, 3: -7, '-1': 1, '-2': Buffer.from(jwk.x, 'base64url'), '-3': Buffer.from(jwk.y, 'base64url') });
  const authData = Buffer.alloc(37 + 16 + 2 + credId.length);
  crypto.createHash('sha256').update(rpId).digest().copy(authData, 0);
  authData[32] = 0x41; // user present + attested credential
  const offset = 37 + 16;
  authData.writeUInt16BE(credId.length, offset);
  authData.set(credId, offset + 2);
  const full = Buffer.concat([authData, cose]);
  const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin })).toString('base64url');
  const attestation = cbor({ fmt: 'none', attStmt: {}, authData: full }).toString('base64url');
  return { privateKey, jwk, clientData, attestation, authData: full };
}

test('WebAuthn verifier accepts ES256 registration and assertion', () => {
  const cred = makeCredential();
  const reg = verifyRegistration({ attestationObject: cred.attestation, clientDataJSON: cred.clientData, challenge, origin, expectedRpId: rpId });
  assert.equal(reg.credentialId, b64(credId));
  assert.equal(reg.alg, -7);
  const assertionAuth = Buffer.from(cred.authData.subarray(0, 37));
  assertionAuth[32] = 0x01;
  const assertionClient = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin })).toString('base64url');
  const signed = Buffer.concat([assertionAuth, crypto.createHash('sha256').update(Buffer.from(assertionClient, 'base64url')).digest()]);
  const signature = crypto.sign('sha256', signed, cred.privateKey);
  const assertion = verifyAssertion({ authenticatorData: b64(assertionAuth), clientDataJSON: assertionClient, signature: b64(signature), challenge, origin, expectedRpId: rpId, publicKey: reg.publicKey, alg: reg.alg, storedSignCount: 0 });
  assert.equal(assertion.signCount, 0);
});

test('WebAuthn verifier rejects a different challenge and origin', () => {
  const cred = makeCredential();
  assert.throws(() => verifyRegistration({ attestationObject: cred.attestation, clientDataJSON: cred.clientData, challenge: 'wrong', origin, expectedRpId: rpId }), /wyzwanie/i);
  assert.throws(() => verifyRegistration({ attestationObject: cred.attestation, clientDataJSON: cred.clientData, challenge, origin: 'https://evil.example', expectedRpId: rpId }), /origin/i);
});
