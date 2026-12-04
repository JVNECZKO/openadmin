import test from 'node:test';
import assert from 'node:assert/strict';
import { uptimePercent } from '../src/statuspage.mjs';

test('status uptime counts only known observations', () => {
  assert.equal(uptimePercent([]), null);
  assert.equal(uptimePercent([{ status: 'ok' }, { status: 'ok' }, { status: 'down' }, { status: 'unknown' }]), 66.7);
  assert.equal(uptimePercent([{ status: 'unknown' }]), null);
});
