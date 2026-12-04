import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBackupReadiness } from '../src/backupreadiness.mjs';

const now = Date.parse('2026-12-04T21:00:00Z');
const recent = new Date(now - 3600000).toISOString();
const runs = [
  { id: 10, status: 'complete', server_id: 1, finished_at: recent },
  { id: 9, status: 'complete', server_id: 2, finished_at: recent },
];
const servers = [
  { id: 1, type: 'sftp', host: 'backup.example.test', enabled: 1 },
  { id: 2, type: 's3', host: 's3.example.test', enabled: 1 },
];

test('3-2-1 readiness requires copies, media, offsite and a verified restore test', () => {
  const ready = evaluateBackupReadiness({
    runs, servers, now, localExists: true,
    restoreTest: { ok: true, verified: true, runId: 10, at: recent },
  });
  assert.equal(ready.copies, 3);
  assert.equal(ready.media.includes('local'), true);
  assert.equal(ready.offsite, 2);
  assert.equal(ready.ready, true);
  assert.equal(ready.score, 100);
});

test('3-2-1 readiness reports missing offsite and restore proof', () => {
  const partial = evaluateBackupReadiness({
    runs: [runs[0]], servers: [{ id: 1, type: 'sftp', host: '127.0.0.1', enabled: 1 }], now, localExists: true,
    restoreTest: { ok: false, verified: false, runId: 10, at: recent },
  });
  assert.equal(partial.copies, 2);
  assert.equal(partial.offsite, 0);
  assert.equal(partial.tested, false);
  assert.equal(partial.ready, false);
  assert.match(partial.requirements.find((item) => item.key === 'offsite').detail, /brak/);
});
