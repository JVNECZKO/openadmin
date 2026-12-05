import test from 'node:test';
import assert from 'node:assert/strict';
import { maintenanceWindowState } from '../src/maintenance.mjs';

test('maintenance window schedules start, active period and expiry', () => {
  const base = Date.parse('2026-01-01T10:00:00Z');
  assert.equal(maintenanceWindowState({ enabled: true }, base).active, true);
  assert.equal(maintenanceWindowState({ enabled: true, from: '2026-01-01T11:00:00Z', until: '2026-01-01T12:00:00Z' }, base).pending, true);
  assert.equal(maintenanceWindowState({ enabled: true, from: '2026-01-01T09:00:00Z', until: '2026-01-01T12:00:00Z' }, base).active, true);
  assert.equal(maintenanceWindowState({ enabled: true, until: '2026-01-01T09:00:00Z' }, base).expired, true);
});
