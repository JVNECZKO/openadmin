import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDnsFailover, buildFailoverEvent } from '../src/dnsfailover.mjs';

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

test('failover event recommends a healthy secondary', () => {
  const state = assessDnsFailover({ localOk: false, peers: [{ host: '203.0.113.20', name: 'dns2', ok: true }] });
  const event = buildFailoverEvent(state, { state: 'healthy' });
  assert.equal(event.event, 'dns.failover.activate');
  assert.equal(event.recommendation.point_ns_to, '203.0.113.20');
  assert.equal(event.previous, 'healthy');
});
