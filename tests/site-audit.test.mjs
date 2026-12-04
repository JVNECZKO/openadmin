import test from 'node:test';
import assert from 'node:assert/strict';
import { auditHtml } from '../src/siteaudit.mjs';

test('site audit passes a compact accessible HTML document', () => {
  const html = '<!doctype html><html lang="pl"><head><title>Dobra strona testowa</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/a.css"></head><body><h1>Nagłówek</h1><img src="a.png" alt="Opis"><script src="/a.js" defer></script></body></html>';
  const result = auditHtml(html, { url: 'https://example.test/', headers: { 'content-type': 'text/html', 'content-encoding': 'gzip', 'cache-control': 'max-age=60' }, elapsedMs: 120, bytes: html.length });
  assert.equal(result.ok, true);
  assert.equal(result.checks.find((c) => c.id === 'viewport').status, 'pass');
  assert.equal(result.checks.find((c) => c.id === 'images').status, 'pass');
  assert.equal(result.score >= 85, true);
});

test('site audit flags missing viewport, alt, language and blocking scripts', () => {
  const html = '<html><head><title>X</title></head><body><h1>A</h1><h1>B</h1><img src="b.png"><script src="/x.js"></script><script src="/y.js"></script><script src="/z.js"></script></body></html>';
  const result = auditHtml(html, { url: 'http://example.test/', headers: {} });
  assert.equal(result.checks.find((c) => c.id === 'viewport').status, 'fail');
  assert.equal(result.checks.find((c) => c.id === 'images').status, 'warn');
  assert.equal(result.checks.find((c) => c.id === 'lang').status, 'warn');
  assert.equal(result.checks.find((c) => c.id === 'blocking').status, 'fail');
  assert.equal(result.score < 60, true);
  assert.equal(result.note.includes('Lighthouse'), true);
});
