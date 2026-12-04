import test from 'node:test';
import assert from 'node:assert/strict';
import { planImapMigration, migrationArgs } from '../src/imapmigration.mjs';

test('IMAP migration plan validates source and owned destination', () => {
  const good = planImapMigration({ sourceHost: 'mail.old.example', sourceUser: 'Me@Old.Example', destination: 'me@new.example', ownedAddresses: ['me@new.example'] });
  assert.equal(good.ok, true);
  assert.equal(good.plan.sourceUser, 'me@old.example');
  assert.equal(planImapMigration({ sourceHost: 'localhost', sourceUser: 'me@old.example', destination: 'me@new.example', ownedAddresses: ['me@new.example'] }).ok, false);
  assert.equal(planImapMigration({ sourceHost: 'mail.old.example', sourceUser: 'bad', destination: 'me@new.example', ownedAddresses: ['me@new.example'] }).ok, false);
  assert.equal(planImapMigration({ sourceHost: 'mail.old.example', sourceUser: 'me@old.example', destination: 'other@new.example', ownedAddresses: ['me@new.example'] }).ok, false);
});

test('IMAP migration args include mapping and source TLS', () => {
  const args = migrationArgs({ sourceHost: 'mail.old.example', sourceUser: 'me@old.example', destination: 'me@new.example' }, { passwordFile: '/tmp/source.pass', ssl: true });
  assert.equal(args.includes('--host1'), true);
  assert.equal(args.includes('mail.old.example'), true);
  assert.equal(args.includes('/tmp/source.pass'), true);
  assert.equal(args.includes('secret'), false);
  assert.equal(args.includes('--user2'), true);
  assert.equal(args[args.indexOf('--user2') + 1], 'me');
  assert.equal(args[args.indexOf('--ssl1') + 1], '1');
});
