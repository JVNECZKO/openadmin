import test from 'node:test';
import assert from 'node:assert/strict';
import { collectVersions, checkVersions } from '../tools/release-check.mjs';

test('release version strings are consistent in the repository', () => {
  const result = checkVersions(collectVersions());
  assert.equal(result.ok, true, JSON.stringify(result.mismatches));
  assert.equal(result.expected, result.versions.runtime);
});

test('release version checker reports mismatches', () => {
  const result = checkVersions({ package: '1.2.0', runtime: '1.1.0', buildInfo: '1.2.0', site: '', readme: '' });
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0].name, 'runtime');
});
