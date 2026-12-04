#!/usr/bin/env node
// Compare two QA screenshot directories with a local PNG decoder.
import fs from 'node:fs';
import path from 'node:path';
import { diffPng } from './png-diff.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const baseline = path.resolve(arg('baseline', ''));
const current = path.resolve(arg('current', ''));
const out = path.resolve(arg('out', path.join(current || '.', 'visual-diff.json')));
const threshold = Number(arg('threshold', '0.1'));
if (!baseline || !current || !fs.existsSync(baseline) || !fs.existsSync(current)) {
  console.error('Usage: node tools/visual-regression.mjs --baseline DIR --current DIR [--threshold 0.1] [--out report.json]');
  process.exit(2);
}
const files = fs.readdirSync(current).filter((name) => name.endsWith('.png')).sort();
const results = [];
for (const name of files) {
  const beforeFile = path.join(baseline, name); const afterFile = path.join(current, name);
  if (!fs.existsSync(beforeFile)) { results.push({ name, status: 'new' }); continue; }
  try {
    const diff = diffPng(fs.readFileSync(beforeFile), fs.readFileSync(afterFile));
    results.push({ name, status: diff.ratio * 100 > threshold ? 'changed' : 'same', ratio: diff.ratio, changed: diff.changed, maxDelta: diff.maxDelta, reason: diff.reason });
  } catch (error) { results.push({ name, status: 'error', error: error.message }); }
}
const failed = results.filter((row) => row.status === 'changed' || row.status === 'error');
const summary = { baseline, current, threshold, compared: results.length, failed: failed.length, changed: results.filter((r) => r.status === 'changed').length, new: results.filter((r) => r.status === 'new').length, errors: results.filter((r) => r.status === 'error').length, results };
fs.writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, results: undefined }, null, 2));
if (failed.length) {
  for (const row of failed) console.log(`${row.status}: ${row.name} ${row.ratio !== undefined ? `(${(row.ratio * 100).toFixed(2)}%)` : row.error || ''}`);
  process.exit(1);
}
