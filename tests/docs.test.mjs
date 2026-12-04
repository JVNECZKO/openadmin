import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('README documents usage, configuration and limitations with examples', () => {
  const readme = fs.readFileSync('README.md', 'utf8');
  for (const heading of ['## Usage', '## Configuration', '## Limitations']) assert.match(readme, new RegExp(`^${heading}$`, 'm'));
  assert.match(readme, /OA_DATA_DIR/);
  assert.match(readme, /OA_PROVIDER=linux/);
  assert.match(readme, /Stripe Checkout/);
  assert.match(readme, /DNS clustering is not implemented/);
});
