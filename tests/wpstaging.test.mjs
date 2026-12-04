import test from 'node:test';
import assert from 'node:assert/strict';
import { wordpressRoot } from '../src/wpstaging.mjs';

test('wordpress root stays inside the account and honours subpaths', () => {
  const root = wordpressRoot('alice', { domain: 'example.test', path: '/' });
  assert.match(root, /homes[/\\]alice[/\\]domains[/\\]example\.test[/\\]public_html$/);
  const sub = wordpressRoot('alice', { domain: 'example.test', path: '/blog' });
  assert.match(sub, /public_html[/\\]blog$/);
  assert.throws(() => wordpressRoot('alice', { domain: 'example.test', path: '../../etc' }), /poza konto/i);
});
