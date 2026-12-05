#!/usr/bin/env node
// Release consistency gate: version strings, build identity, and packaging files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function collectVersions(root = ROOT) {
  const read = (file) => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
  const packageJson = JSON.parse(read('package.json') || '{}');
  const config = read('src/config.mjs');
  const buildInfo = (() => { try { return JSON.parse(read('build-info.json') || '{}'); } catch { return {}; } })();
  const site = read('site/build.py');
  const readme = read('README.md');
  return {
    package: String(packageJson.version || ''),
    runtime: /export const VERSION = '([^']+)'/.exec(config)?.[1] || '',
    buildInfo: String(buildInfo.version || ''),
    site: /^VERSION = "([^"]+)"/m.exec(site)?.[1] || '',
    readme: /releases\/download\/v([^/]+)\//.exec(readme)?.[1] || '',
  };
}

export function checkVersions(versions, { allowMismatch = false } = {}) {
  const values = Object.entries(versions).filter(([, value]) => value);
  const expected = versions.package || versions.runtime;
  const mismatches = values.filter(([, value]) => value !== expected).map(([name, value]) => ({ name, value, expected }));
  return { ok: allowMismatch || mismatches.length === 0, expected, versions, mismatches };
}

function main() {
  const result = checkVersions(collectVersions());
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log(`version consistency: OK (${result.expected})`);
  else {
    console.error(`version consistency: MISMATCH (expected ${result.expected})`);
    for (const item of result.mismatches) console.error(`  ${item.name}: ${item.value}`);
  }
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
