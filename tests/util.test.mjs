import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateTimeInput } from '../src/util.mjs';

test('localDateTimeInput round-trips an instant in server local time', () => {
  const iso = '2026-01-02T03:04:00.000Z';
  const local = localDateTimeInput(iso);
  assert.match(local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.equal(new Date(local).getTime(), new Date(iso).getTime());
  assert.equal(localDateTimeInput(''), '');
  assert.equal(localDateTimeInput('not-a-date'), '');
});
