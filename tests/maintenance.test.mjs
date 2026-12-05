import test from 'node:test';
import assert from 'node:assert/strict';
import { maintenanceState, saveMaintenance } from '../src/maintenance.mjs';


test('a disabled maintenance window is not announced as planned', async () => {
  const future = new Date(Date.now() + 3600000).toISOString();
  const saved = saveMaintenance({ enabled: false, from: future, message: 'Nieaktywne okno' });
  assert.equal(saved.ok, true);
  const state = maintenanceState();
  assert.equal(state.enabled, false);
  assert.equal(state.pending, false);
  saveMaintenance({ enabled: true, message: 'Aktywne okno' });
  const first = maintenanceState().started_at;
  saveMaintenance({ enabled: true, message: 'Aktywne okno 2' });
  assert.equal(maintenanceState().started_at, first);
});
