import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { encryptBackupFile } from '../src/backupcrypto.mjs';

test('CLI decrypts an encrypted backup with an environment passphrase', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-cli-'));
  try {
    const input = path.join(dir, 'archive.tar.gz'); const encrypted = path.join(dir, 'archive.tar.gz.oaenc'); const output = path.join(dir, 'restored.tar.gz');
    fs.writeFileSync(input, 'cli backup payload');
    encryptBackupFile(input, encrypted, 'cli-passphrase-123');
    const result = spawnSync(process.execPath, ['bin/openadmin.mjs', 'backup-decrypt', encrypted, output], {
      cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, OA_DATA_DIR: dir, OA_BACKUP_PASSPHRASE: 'cli-passphrase-123' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readFileSync(output), Buffer.from('cli backup payload'));
    const second = spawnSync(process.execPath, ['bin/openadmin.mjs', 'backup-decrypt', encrypted, output], { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, OA_DATA_DIR: dir, OA_BACKUP_PASSPHRASE: 'cli-passphrase-123' } });
    assert.notEqual(second.status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
