import test from 'node:test';
import assert from 'node:assert/strict';
import { daysUntil, renewalState, renewalCandidates } from '../src/domainrenewal.mjs';

const now = Date.parse('2026-12-04T12:00:00Z');
const dateAfter = (days) => new Date(now + days * 86400000).toISOString().slice(0, 10);

test('domain renewal state covers unset, expired, critical, warning and ok', () => {
  assert.equal(renewalState(null, { now }).status, 'unset');
  assert.equal(renewalState(dateAfter(-2), { now }).status, 'expired');
  assert.equal(renewalState(dateAfter(3), { now }).status, 'critical');
  assert.equal(renewalState(dateAfter(20), { now }).status, 'warning');
  assert.equal(renewalState(dateAfter(90), { now }).status, 'ok');
  assert.equal(daysUntil(dateAfter(10), now), 10);
});

test('renewal candidates are limited to the next 30 days and sorted', () => {
  const rows = renewalCandidates([
    { id: 1, name: 'later.test', expires_at: dateAfter(90) },
    { id: 2, name: 'soon.test', expires_at: dateAfter(5) },
    { id: 3, name: 'month.test', expires_at: dateAfter(29) },
    { id: 4, name: 'nodate.test', expires_at: null },
  ], { now, withinDays: 30 });
  assert.deepEqual(rows.map((row) => row.domain.name), ['soon.test', 'month.test']);
  assert.equal(rows[0].state.days, 5);
});
