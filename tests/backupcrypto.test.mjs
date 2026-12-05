import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptBackupFile, decryptBackupFile, isEncryptedFile } from '../src/backupcrypto.mjs';

test('backup encryption round-trips with AES-256-GCM and wrong passphrase fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-crypto-'));
  const input = path.join(dir, 'archive.tar.gz'); const encrypted = path.join(dir, 'archive.tar.gz.oaenc'); const decrypted = path.join(dir, 'out.tar.gz');
  try {
    fs.writeFileSync(input, 'openadmin backup payload');
    const result = encryptBackupFile(input, encrypted, 'correct horse battery');
    assert.equal(result.ok, true);
    assert.equal(isEncryptedFile(encrypted), true);
    assert.equal(isEncryptedFile(input), false);
    decryptBackupFile(encrypted, decrypted, 'correct horse battery');
    assert.deepEqual(fs.readFileSync(decrypted), fs.readFileSync(input));
    assert.throws(() => decryptBackupFile(encrypted, decrypted, 'correct horse battery'), /already exists/i);
    assert.throws(() => decryptBackupFile(encrypted, path.join(dir, 'wrong.tar.gz'), 'wrong passphrase'), /authenticate|Unsupported|bad decrypt/i);
    const tampered = Buffer.from(fs.readFileSync(encrypted));
    tampered[tampered.length - 20] ^= 0xff;
    fs.writeFileSync(encrypted, tampered);
    assert.throws(() => decryptBackupFile(encrypted, path.join(dir, 'tampered.tar.gz'), 'correct horse battery'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
