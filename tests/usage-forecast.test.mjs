import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastQuota, forecastAccount, daysLabel, digestText } from '../src/usageforecast.mjs';

test('forecast quota projects additive disk growth and rate bandwidth', () => {
  const disk = forecastQuota({ used: 900, limit: 1000, history: [30, 40, 50], horizonDays: 30 });
  assert.equal(disk.daily, 40);
  assert.equal(disk.projected, 2100);
  assert.equal(disk.risk, 'critical');
  assert.equal(disk.daysLeft, 3);
  const bw = forecastQuota({ used: 500, limit: 1000, history: [10, 10, 10], projectMode: 'rate', horizonDays: 30 });
  assert.equal(bw.projected, 300);
  assert.equal(bw.projectedPercent, 30);
});

test('forecast account reports unlimited and at-risk resources', () => {
  const series = Array.from({ length: 7 }, (_, i) => ({ day: `2026-01-0${i + 1}`, disk_mb: 100 + i * 10, bandwidth_mb: 20 }));
  const account = forecastAccount({ series, diskLimitMB: 200, bandwidthLimitMB: 0 });
  assert.equal(account.bandwidth.risk, 'unlimited');
  assert.equal(account.disk.risk === 'critical' || account.disk.risk === 'high', true);
  assert.equal(account.atRisk, true);
  assert.equal(daysLabel(null), 'brak trendu');
  assert.match(digestText([{ username: 'demo', atRisk: true, disk: { risk: 'high', percent: 90, daysLeft: 4 }, bandwidth: { risk: 'ok', percent: 20, daysLeft: null } }]), /demo/);
});
