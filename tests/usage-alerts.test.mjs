import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateUsage, DEFAULT_THRESHOLDS } from '../src/usagealerts.mjs';

test('usage thresholds skip unlimited metrics and mark near-limit accounts', () => {
  const none = evaluateUsage({ disk: { used: 900, limit: 1000 }, bandwidth: { used: 0, limit: 0 }, mailbox: { used: 1, limit: 100 } }, DEFAULT_THRESHOLDS);
  assert.equal(none.length, 1);
  assert.equal(none[0].key, 'disk');
  assert.equal(none[0].severity, 'warn');
  const danger = evaluateUsage({ disk: { used: 990, limit: 1000 }, bandwidth: { used: 0, limit: 0 }, mailbox: { used: 0, limit: 0 } }, DEFAULT_THRESHOLDS);
  assert.equal(danger[0].severity, 'danger');
  assert.equal(evaluateUsage({ disk: { used: 0, limit: 0 }, bandwidth: { used: 0, limit: 0 }, mailbox: { used: 0, limit: 0 } }, DEFAULT_THRESHOLDS).length, 0);
});
