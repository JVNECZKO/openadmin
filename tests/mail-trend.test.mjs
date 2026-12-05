import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeliveryTrend } from '../src/mailops.mjs';

test('mail delivery trend groups three daily states and computes failure rate', () => {
  const now = Date.parse('2026-01-03T12:00:00Z');
  const trend = buildDeliveryTrend([
    { day: '2026-01-02', status: 'delivered', count: 8 },
    { day: '2026-01-02', status: 'failed', count: 2 },
    { day: '2026-01-03', status: 'deferred', count: 5 },
  ], { days: 3, now });
  assert.equal(trend.length, 3);
  assert.equal(trend[1].delivered, 8);
  assert.equal(trend[1].failed, 2);
  assert.equal(trend[1].failure_rate, 20);
  assert.equal(trend[2].deferred, 5);
  assert.equal(trend[0].total, 0);
});
