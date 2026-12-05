import test from 'node:test';
import assert from 'node:assert/strict';
import { uptimePercent } from '../src/statuspage.mjs';

test('status uptime counts only known observations', () => {
  assert.equal(uptimePercent([]), null);
  assert.equal(uptimePercent([{ status: 'ok' }, { status: 'ok' }, { status: 'down' }, { status: 'unknown' }]), 66.7);
  assert.equal(uptimePercent([{ status: 'unknown' }]), null);
});

test('status daily buckets classify uptime and missing days', async () => {
  const { buildDailyBuckets } = await import('../src/statuspage.mjs');
  const now = Date.parse('2026-01-03T12:00:00Z');
  const rows = [
    { day: '2026-01-01', samples: 10, ok: 10 },
    { day: '2026-01-02', samples: 20, ok: 19 },
    { day: '2026-01-03', samples: 10, ok: 5 },
  ];
  const buckets = buildDailyBuckets(rows, { days: 3, now });
  assert.equal(buckets.length, 3);
  assert.equal(buckets[0].state, 'ok');
  assert.equal(buckets[1].state, 'warn');
  assert.equal(buckets[2].state, 'down');
  assert.equal(buildDailyBuckets([], { days: 2, now })[0].state, 'empty');
});
