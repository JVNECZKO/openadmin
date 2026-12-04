import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRdap } from '../src/domainstatus.mjs';

test('RDAP transfer readiness parses registrar, lock and expiration', () => {
  const locked = parseRdap({
    ldhName: 'example.com',
    status: ['clientTransferProhibited', 'active'],
    events: [{ eventAction: 'expiration', eventDate: '2027-01-01T00:00:00Z' }],
    entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Example Registrar']]] }],
  });
  assert.equal(locked.domain, 'example.com');
  assert.equal(locked.registrar, 'Example Registrar');
  assert.equal(locked.transferLocked, true);
  assert.equal(locked.ready, false);
  assert.equal(locked.blockers.includes('clientTransferProhibited'), true);
  const ready = parseRdap({ ldhName: 'example.com', status: ['active'], entities: [] });
  assert.equal(ready.ready, true);
  assert.equal(ready.transferLocked, false);
});
