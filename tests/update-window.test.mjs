import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUpdateWindow, updateWindowState } from '../src/updatewindow.mjs';

test('update window validates times and timezone', () => {
  assert.equal(normalizeUpdateWindow({ enabled: '1', start: '02:00', end: '04:00', timezone: 'UTC' }).ok, true);
  assert.equal(normalizeUpdateWindow({ start: '25:00', end: '04:00' }).ok, false);
  assert.equal(normalizeUpdateWindow({ start: '04:00', end: '04:00' }).ok, false);
  assert.equal(normalizeUpdateWindow({ timezone: 'Not/AZone' }).ok, false);
});

test('update window is open only inside its daily interval', () => {
  const window = { enabled: '1', start: '02:00', end: '04:00', timezone: 'UTC' };
  assert.equal(updateWindowState(window, new Date('2026-12-04T03:00:00Z')).open, true);
  assert.equal(updateWindowState(window, new Date('2026-12-04T05:00:00Z')).open, false);
  assert.equal(updateWindowState({ enabled: '0', start: '02:00', end: '04:00', timezone: 'UTC' }, new Date('2026-12-04T05:00:00Z')).open, true);
});

test('update window supports an interval crossing midnight', () => {
  const window = { enabled: '1', start: '23:00', end: '01:00', timezone: 'UTC' };
  assert.equal(updateWindowState(window, new Date('2026-12-04T23:30:00Z')).open, true);
  assert.equal(updateWindowState(window, new Date('2026-12-05T00:30:00Z')).open, true);
  assert.equal(updateWindowState(window, new Date('2026-12-05T02:00:00Z')).open, false);
});
