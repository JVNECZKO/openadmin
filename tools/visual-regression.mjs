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
const htmlOut = arg('html', '');
const update = args.includes('--update');
const threshold = Number(arg('threshold', '0.1'));
if (update) {
  if (!baseline || !current || !fs.existsSync(current)) { console.error('Usage: --update needs --baseline DIR --current DIR'); process.exit(2); }
  fs.mkdirSync(baseline, { recursive: true });
  let copied = 0;
  for (const name of fs.readdirSync(current).filter((entry) => entry.endsWith('.png'))) {
    fs.copyFileSync(path.join(current, name), path.join(baseline, name)); copied++;
  }
  console.log(`visual baseline updated: ${copied} screenshot(s) -> ${baseline}`);
  process.exit(0);
}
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
if (htmlOut) {
  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const changed = results.filter((row) => row.status === 'changed' || row.status === 'error');
  const cards = changed.map((row) => {
    const before = fs.readFileSync(path.join(baseline, row.name)).toString('base64');
    const after = fs.readFileSync(path.join(current, row.name)).toString('base64');
    return `<section><h2>${esc(row.name)} — ${row.ratio !== undefined ? `${(row.ratio * 100).toFixed(2)}%` : esc(row.error || '')}</h2><div class="pair"><figure><figcaption>baseline</figcaption><img src="data:image/png;base64,${before}" alt="baseline"></figure><figure><figcaption>current</figcaption><img src="data:image/png;base64,${after}" alt="current"></figure></div></section>`;
  }).join('\n');
  fs.writeFileSync(htmlOut, `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Visual diff</title><style>body{font-family:system-ui;margin:2rem;background:#f5f7fa;color:#17202a}.pair{display:grid;grid-template-columns:1fr 1fr;gap:1rem}img{max-width:100%;border:1px solid #ccd}figure{margin:0}figcaption{font-weight:600;margin:.4rem 0}section{background:#fff;padding:1rem;margin:1rem 0;border-radius:8px}</style></head><body><h1>Visual diff</h1><p>${summary.changed} changed / ${summary.compared} compared</p>${cards || '<p>Brak różnic.</p>'}</body></html>`);
}
console.log(JSON.stringify({ ...summary, results: undefined }, null, 2));
if (failed.length) {
  for (const row of failed) console.log(`${row.status}: ${row.name} ${row.ratio !== undefined ? `(${(row.ratio * 100).toFixed(2)}%)` : row.error || ''}`);
  process.exit(1);
}
