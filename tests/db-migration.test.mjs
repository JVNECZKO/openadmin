import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

test('an older users table is migrated before schema indexes run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-migrate-'));
  try {
    const file = path.join(dir, 'openadmin.db');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, password TEXT, email TEXT, level TEXT, owner TEXT, package TEXT, domain TEXT, ip TEXT, suspended INTEGER DEFAULT 0, suspended_reason TEXT, notes TEXT, language TEXT, skin TEXT, created_at TEXT, last_login TEXT, login_count INTEGER DEFAULT 0, last_ip TEXT, must_change_password INTEGER DEFAULT 0, api_enabled INTEGER DEFAULT 1, twofa_secret TEXT, twofa_enabled INTEGER DEFAULT 0, ui_mode TEXT, shell_enabled INTEGER DEFAULT 0, demo INTEGER DEFAULT 0, reseller_plan TEXT, home_path TEXT, webdisk_enabled INTEGER DEFAULT 0, suspended_until TEXT)');
    db.close();
    const script = "import { getDb } from './src/db.mjs'; getDb();";
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, OA_DATA_DIR: dir },
    });
    assert.equal(result.status, 0, result.stderr);
    const check = new DatabaseSync(file);
    const columns = check.prepare('PRAGMA table_info(users)').all().map((row) => row.name);
    check.close();
    assert.equal(columns.includes('team_owner'), true);
    assert.equal(columns.includes('suspended_until'), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
