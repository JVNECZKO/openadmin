import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDnsFailover } from '../src/dnsfailover.mjs';

test('DNS failover states distinguish healthy, degraded and critical', () => {
  const healthy = assessDnsFailover({ localOk: true, peers: [{ host: 'dns2', ok: true }] });
  assert.equal(healthy.state, 'healthy');
  assert.equal(healthy.ready, true);
  assert.equal(healthy.active, false);
  const degraded = assessDnsFailover({ localOk: false, peers: [{ host: 'dns2', ok: true }] });
  assert.equal(degraded.state, 'degraded');
  assert.equal(degraded.active, true);
  assert.match(degraded.summary, /secondary/);
  const critical = assessDnsFailover({ localOk: false, peers: [{ host: 'dns2', ok: false }] });
  assert.equal(critical.state, 'critical');
  assert.equal(critical.ready, false);
  assert.equal(critical.active, false);
});
