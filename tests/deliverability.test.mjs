import test from 'node:test';
import assert from 'node:assert/strict';
import { assessMailAuthentication, checkRbl } from '../src/mailops.mjs';

test('deliverability scores a healthy SPF/DKIM/DMARC setup', () => {
  const result = assessMailAuthentication('example.test', {
    spfRecords: ['v=spf1 a mx -all'],
    dkimRecords: ['v=DKIM1; k=rsa; p=test-public-key'],
    dmarcRecords: ['v=DMARC1; p=reject; rua=mailto:dmarc@example.test'],
  });
  assert.equal(result.score, 100);
  assert.equal(result.checks.every((check) => check.ok), true);
  assert.deepEqual(result.recommendations, []);
});

test('deliverability explains multiple SPF records, empty DKIM and DMARC none', () => {
  const result = assessMailAuthentication('example.test', {
    spfRecords: ['v=spf1 a ~all', 'v=spf1 mx ~all'],
    dkimRecords: ['v=DKIM1; k=rsa; p='],
    dmarcRecords: ['v=DMARC1; p=none'],
  });
  assert.equal(result.score < 60, true);
  assert.equal(result.checks.find((check) => check.id === 'spf').ok, false);
  assert.equal(result.checks.find((check) => check.id === 'dkim').ok, false);
  assert.equal(result.recommendations.some((item) => /wiele rekordów SPF/i.test(item)), true);
  assert.equal(result.recommendations.some((item) => /DMARC/i.test(item)), true);
});

test('RBL check detects listings and skips private addresses', () => {
  const calls = [];
  const result = checkRbl('203.0.113.7', ['bl.example', 'clean.example'], {
    digFn: (name) => {
      calls.push(name);
      return name.startsWith('7.113.0.203.bl.example') ? ['127.0.0.2'] : [];
    },
  });
  assert.deepEqual(result.listed, ['bl.example']);
  assert.equal(result.zones.length, 2);
  assert.deepEqual(calls, ['7.113.0.203.bl.example', '7.113.0.203.clean.example']);
  assert.equal(checkRbl('192.168.1.5', ['bl.example']).skipped, true);
  assert.equal(checkRbl('not-an-ip', ['bl.example']).skipped, true);
});
