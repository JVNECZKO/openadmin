import test from 'node:test';
import assert from 'node:assert/strict';
import { auditJsonl, auditCsv, signAuditPayload } from '../src/auditexport.mjs';

const rows = [
  { id: 2, actor: 'admin', level: 'admin', action: 'login', target: '', ip: '127.0.0.1', created_at: '2026-12-04T10:00:00Z' },
  { id: 3, actor: 'reseller', level: 'reseller', action: 'invoice.create', target: 'FV/1', ip: '10.0.0.1', created_at: '2026-12-04T10:01:00Z' },
  { id: 4, actor: '=evil', level: 'user', action: '+cmd', target: '@target', ip: '127.0.0.2', created_at: '2026-12-04T10:02:00Z' },
  { id: 5, actor: ' \t=spaced', level: 'user', action: 'read', target: '', ip: '127.0.0.3', created_at: '2026-12-04T10:03:00Z' },
];

test('audit export emits stable JSONL and escaped CSV', () => {
  const lines = auditJsonl(rows).trim().split('\n');
  assert.equal(lines.length, 4);
  assert.equal(JSON.parse(lines[0]).action, 'login');
  const csv = auditCsv(rows);
  assert.match(csv, /^id,actor,level,action,target,ip,created_at/);
  assert.match(csv, /"invoice\.create"/);
  assert.match(csv, /"10\.0\.0\.1"/);
  assert.match(csv, /"'=evil"/);
  assert.match(csv, /"'\+cmd"/);
});

test('audit webhook signature is deterministic HMAC-SHA256', () => {
  const body = auditJsonl(rows);
  assert.equal(signAuditPayload('secret', body), signAuditPayload('secret', body));
  assert.notEqual(signAuditPayload('secret', body), signAuditPayload('other', body));
  assert.match(signAuditPayload('secret', body), /^[a-f0-9]{64}$/);
});
