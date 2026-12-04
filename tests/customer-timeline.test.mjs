import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineCategory } from '../src/customertimeline.mjs';

test('customer timeline maps audit actions to readable categories', () => {
  assert.equal(timelineCategory('domain.update'), 'Domena i DNS');
  assert.equal(timelineCategory('email.create'), 'Poczta');
  assert.equal(timelineCategory('backup.create.request'), 'Kopie zapasowe');
  assert.equal(timelineCategory('login'), 'Bezpieczeństwo');
  assert.equal(timelineCategory('unknown.action'), 'Inne');
});
