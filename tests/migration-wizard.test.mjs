import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChecklist } from '../src/migrationwizard.mjs';

test('migration checklist reports real evidence and cutover progress', () => {
  const empty = buildChecklist();
  assert.equal(empty.done, 0);
  assert.equal(empty.total, 7);
  const ready = buildChecklist({ siteFiles: 5, databases: 1, mailboxes: 2, dnsRecords: 4, backupImports: 1, mailImports: 1, cutover: true });
  assert.equal(ready.done, 7);
  assert.equal(ready.steps.find((step) => step.key === 'cutover').done, true);
});
