import test from 'node:test';
import assert from 'node:assert/strict';
import { mapOidcRole } from '../src/oidc.mjs';

test('OIDC group mapping selects the first known team role', () => {
  const mapping = { 'oa-support': 'support', 'oa-billing': 'billing', 'oa-owner': 'manager' };
  assert.deepEqual(mapOidcRole({ groups: ['oa-owner', 'oa-billing'] }, mapping), { role: 'manager', group: 'oa-owner' });
  assert.deepEqual(mapOidcRole({ groups: 'oa-billing' }, mapping), { role: 'billing', group: 'oa-billing' });
  assert.equal(mapOidcRole({ groups: ['unknown'] }, mapping), null);
  assert.equal(mapOidcRole({ groups: ['oa-admin'] }, { 'oa-admin': 'superadmin' }), null);
});
