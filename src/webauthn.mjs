// Minimal dependency-free WebAuthn verifier for platform passkeys.
// Supports ES256, RS256 and EdDSA public keys and the "none" attestation
// statement. The RP trusts only the credential public key extracted from the
// authenticator data; attestation provenance is intentionally not asserted.
import crypto from 'node:crypto';

export class WebAuthnError extends Error {
  constructor(code, message) { super(message); this.name = 'WebAuthnError'; this.code = code; }
}

const fail = (code, message) => { throw new WebAuthnError(code, message); };

export function b64url(value) {
  return Buffer.from(value).toString('base64url');
}

export function fromB64url(value) {
  const text = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text)) fail('invalid_base64url', 'Nieprawidłowy format base64url');
  return Buffer.from(text, 'base64url');
}

function readLength(buf, offset, add) {
  if (add < 24) return [add, offset];
  if (add === 24) return [buf.readUInt8(offset), offset + 1];
  if (add === 25) return [buf.readUInt16BE(offset), offset + 2];
  if (add === 26) return [buf.readUInt32BE(offset), offset + 4];
  if (add === 27) {
    const value = buf.readBigUInt64BE(offset);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail('cbor_too_large', 'CBOR przekracza bezpieczny rozmiar');
    return [Number(value), offset + 8];
  }
  fail('cbor_indefinite', 'Nieobsługiwany CBOR o nieokreślonej długości');
}

function decodeAt(buf, offset = 0) {
  if (offset >= buf.length) fail('cbor_eof', 'Niepełny CBOR');
  const initial = buf[offset++];
  const major = initial >> 5;
  const add = initial & 0x1f;
  if (major === 7) {
    if (add === 20) return [false, offset];
    if (add === 21) return [true, offset];
    if (add === 22) return [null, offset];
    if (add === 25) return [buf.readUInt16BE(offset) / 100, offset + 2];
    if (add === 26) return [buf.readFloatBE(offset), offset + 4];
    if (add === 27) return [buf.readDoubleBE(offset), offset + 8];
    fail('cbor_simple', 'Nieobsługiwana wartość CBOR');
  }
  let length;
  [length, offset] = readLength(buf, offset, add);
  if (major === 0) return [length, offset];
  if (major === 1) return [-1 - length, offset];
  if (major === 2) {
    if (offset + length > buf.length) fail('cbor_eof', 'Niepełny bajt CBOR');
    return [buf.subarray(offset, offset + length), offset + length];
  }
  if (major === 3) {
    if (offset + length > buf.length) fail('cbor_eof', 'Niepełny tekst CBOR');
    return [buf.subarray(offset, offset + length).toString('utf8'), offset + length];
  }
  if (major === 4) {
    const arr = [];
    for (let i = 0; i < length; i++) { let v; [v, offset] = decodeAt(buf, offset); arr.push(v); }
    return [arr, offset];
  }
  if (major === 5) {
    const out = {};
    for (let i = 0; i < length; i++) {
      let key; let val;
      [key, offset] = decodeAt(buf, offset);
      [val, offset] = decodeAt(buf, offset);
      out[String(key)] = val;
    }
    return [out, offset];
  }
  if (major === 6) { let v; [v, offset] = decodeAt(buf, offset); return [v, offset]; }
  fail('cbor_major', `Nieobsługiwany typ CBOR ${major}`);
}

export function decodeCbor(buf) { const [value] = decodeAt(Buffer.from(buf)); return value; }

function parseAuthData(authData) {
  if (!Buffer.isBuffer(authData) || authData.length < 37) fail('auth_data', 'Niepełne authenticatorData');
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const signCount = authData.readUInt32BE(33);
  const result = { rpIdHash, flags, signCount, credentialId: null, publicKeyJwk: null, alg: null };
  if (flags & 0x40) {
    let offset = 37 + 16; // AAGUID
    if (offset + 2 > authData.length) fail('auth_data', 'Brak długości credentialId');
    const idLength = authData.readUInt16BE(offset);
    offset += 2;
    if (offset + idLength > authData.length) fail('auth_data', 'Niepełny credentialId');
    result.credentialId = authData.subarray(offset, offset + idLength);
    offset += idLength;
    if (offset >= authData.length) fail('auth_data', 'Brak klucza publicznego');
    const cose = decodeAt(authData, offset)[0];
    result.alg = Number(cose[3]);
    result.publicKeyJwk = coseToJwk(cose, result.alg);
  }
  return result;
}

function coseToJwk(cose, alg) {
  const kty = Number(cose[1]);
  const crv = Number(cose[-1]);
  if (alg === -7 || kty === 2) {
    if (crv !== 1) fail('cose_curve', 'Nieobsługiwana krzywa passkey');
    return { kty: 'EC', crv: 'P-256', x: b64url(cose[-2]), y: b64url(cose[-3]), ext: true };
  }
  if (alg === -257 || kty === 3) {
    return { kty: 'RSA', n: b64url(cose[-1]), e: b64url(cose[-2]), ext: true };
  }
  if (alg === -8 || kty === 1) {
    if (crv !== 6) fail('cose_curve', 'Nieobsługiwana krzywa EdDSA');
    return { kty: 'OKP', crv: 'Ed25519', x: b64url(cose[-2]), ext: true };
  }
  fail('cose_alg', 'Nieobsługiwany algorytm klucza passkey');
}

function parseClientData(clientDataJSON, expectedType, expectedChallenge, expectedOrigin) {
  let data;
  try { data = JSON.parse(fromB64url(clientDataJSON).toString('utf8')); }
  catch { fail('client_data', 'Nieprawidłowy clientDataJSON'); }
  if (data.type !== expectedType) fail('client_type', 'Nieprawidłowy typ operacji WebAuthn');
  if (data.challenge !== expectedChallenge) fail('challenge', 'Nieprawidłowe wyzwanie WebAuthn');
  if (data.origin !== expectedOrigin) fail('origin', 'Nieprawidłowy origin WebAuthn');
  return data;
}

export function rpIdFor(origin) {
  try { return new URL(origin).hostname; } catch { fail('origin', 'Nieprawidłowy origin'); }
}

export function verifyRegistration({ attestationObject, clientDataJSON, challenge, origin, expectedRpId }) {
  const parsedClient = parseClientData(clientDataJSON, 'webauthn.create', challenge, origin);
  const attestation = decodeCbor(fromB64url(attestationObject));
  const authData = attestation?.authData;
  if (!Buffer.isBuffer(authData)) fail('attestation', 'Brak authenticatorData');
  const rpId = expectedRpId || rpIdFor(origin);
  const parsed = parseAuthData(authData);
  if (crypto.createHash('sha256').update(rpId).digest().compare(parsed.rpIdHash) !== 0) fail('rp_id', 'Passkey należy do innej domeny');
  if (!(parsed.flags & 0x01)) fail('user_present', 'Użytkownik nie potwierdził passkey');
  if (!parsed.credentialId || !parsed.publicKeyJwk) fail('credential', 'Brak klucza passkey');
  try { crypto.createPublicKey({ key: parsed.publicKeyJwk, format: 'jwk' }); }
  catch { fail('public_key', 'Nieprawidłowy klucz publiczny passkey'); }
  return {
    credentialId: b64url(parsed.credentialId),
    publicKey: JSON.stringify(parsed.publicKeyJwk),
    alg: parsed.alg,
    signCount: parsed.signCount,
    userVerified: !!(parsed.flags & 0x04),
    clientData: parsedClient,
  };
}

export function verifyAssertion({ authenticatorData, clientDataJSON, signature, challenge, origin, expectedRpId, publicKey, alg, storedSignCount = 0 }) {
  parseClientData(clientDataJSON, 'webauthn.get', challenge, origin);
  const auth = fromB64url(authenticatorData);
  const parsed = parseAuthData(auth);
  const rpId = expectedRpId || rpIdFor(origin);
  if (crypto.createHash('sha256').update(rpId).digest().compare(parsed.rpIdHash) !== 0) fail('rp_id', 'Passkey należy do innej domeny');
  if (!(parsed.flags & 0x01)) fail('user_present', 'Użytkownik nie potwierdził passkey');
  if (storedSignCount > 0 && parsed.signCount > 0 && parsed.signCount <= storedSignCount) fail('counter', 'Licznik passkey nie zwiększył się');
  const signed = Buffer.concat([auth, crypto.createHash('sha256').update(fromB64url(clientDataJSON)).digest()]);
  const key = crypto.createPublicKey({ key: JSON.parse(publicKey), format: 'jwk' });
  const sig = fromB64url(signature);
  const ok = alg === -8
    ? crypto.verify(null, signed, key, sig)
    : crypto.verify('sha256', signed, key, sig);
  if (!ok) fail('signature', 'Nieprawidłowy podpis passkey');
  return { signCount: parsed.signCount, userVerified: !!(parsed.flags & 0x04) };
}
