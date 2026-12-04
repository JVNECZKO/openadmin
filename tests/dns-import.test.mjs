import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBindRecords, recordsFromCloudflare, recordsFromRoute53, diffRecords, normalizeName } from '../src/dnsimport.mjs';

test('BIND import normalizes names and priorities', () => {
  const records = parseBindRecords(`
$TTL 3600
@ IN A 192.0.2.10
mail IN A 192.0.2.20
@ IN MX 10 mail.example.test.
www 600 IN CNAME example.test.
@ IN TXT "v=spf1 -all"
`, 'example.test');
  assert.equal(records.find((r) => r.type === 'A' && r.name === 'mail').value, '192.0.2.20');
  assert.equal(records.find((r) => r.type === 'MX').priority, 10);
  assert.equal(records.find((r) => r.type === 'MX').value, 'mail.example.test');
  assert.equal(records.find((r) => r.type === 'CNAME').name, 'www');
  assert.equal(records.find((r) => r.type === 'TXT').value, 'v=spf1 -all');
});

test('diff classifies added, changed and removed records', () => {
  const diff = diffRecords(
    [{ name: '@', type: 'A', value: '192.0.2.1', priority: null, ttl: 3600 }, { name: 'old', type: 'A', value: '192.0.2.2', priority: null, ttl: 3600 }],
    [{ name: '@', type: 'A', value: '192.0.2.99', priority: null, ttl: 3600 }, { name: 'new', type: 'TXT', value: 'v=spf1 -all', priority: null, ttl: 3600 }],
  );
  assert.equal(diff.counts.changed, 1);
  assert.equal(diff.counts.added, 1);
  assert.equal(diff.counts.removed, 1);
  assert.equal(diff.rows.find((r) => r.name === 'new').status, 'added');
});

test('Cloudflare and Route53 exports map to the same record shape', () => {
  const cf = recordsFromCloudflare([{ name: 'mail.example.test', type: 'MX', content: 'mail.example.test', priority: 10, ttl: 300 }], 'example.test');
  assert.deepEqual(cf[0], { name: 'mail', type: 'MX', value: 'mail.example.test', priority: 10, ttl: 300 });
  const r53 = recordsFromRoute53({ ResourceRecordSets: [{ Name: 'www.example.test.', Type: 'A', TTL: 600, ResourceRecords: [{ Value: '192.0.2.7' }] }] }, 'example.test');
  assert.equal(r53[0].name, 'www');
  assert.equal(r53[0].value, '192.0.2.7');
  assert.throws(() => normalizeName('../etc', 'example.test'));
});
