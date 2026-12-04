import test from 'node:test';
import assert from 'node:assert/strict';
import { watchdogDecision } from '../src/updates.mjs';

test('update watchdog clears, waits or rolls back based on health and grace', () => {
  const base = { oldRoot: '/tmp/old', swapped: ['src'], committedAt: new Date('2026-01-01T00:00:00Z').toISOString() };
  assert.equal(watchdogDecision(base, { healthOk: true, now: new Date('2026-01-01T00:10:00Z').getTime() }).action, 'none');
  assert.equal(watchdogDecision(base, { healthOk: true, now: new Date('2026-01-01T02:00:00Z').getTime() }).action, 'clear');
  assert.equal(watchdogDecision(base, { healthOk: false, now: new Date('2026-01-01T00:10:00Z').getTime() }).action, 'rollback');
  assert.equal(watchdogDecision({ ...base, rolledBackAt: 'x' }, { healthOk: false }).action, 'none');
  assert.equal(watchdogDecision({}, { healthOk: false }).action, 'clear');
});
