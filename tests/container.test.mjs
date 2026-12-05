import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('container image is non-root, data-backed and health-checked', () => {
  const dockerfile = fs.readFileSync('Dockerfile', 'utf8');
  assert.match(dockerfile, /FROM node:22\.5/);
  assert.match(dockerfile, /USER openadmin/);
  assert.match(dockerfile, /OA_DATA_DIR=\/var\/lib\/openadmin/);
  assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/healthz/);
  assert.match(dockerfile, /VOLUME \["\/var\/lib\/openadmin"\]/);
  assert.doesNotMatch(dockerfile, /npm install/);
});

test('compose uses a named data volume and does not expose the Docker socket', () => {
  const compose = fs.readFileSync('docker-compose.yml', 'utf8');
  assert.match(compose, /openadmin-data:\/var\/lib\/openadmin/);
  assert.match(compose, /"2222:2222"/);
  assert.doesNotMatch(compose, /docker\.sock|privileged:\s*true/);
  assert.match(compose, /read_only: true/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /cap_drop:\s*\n\s*- ALL/);
  assert.match(compose, /tmpfs:/);
  assert.match(compose, /OA_DATA_DIR: "\/var\/lib\/openadmin"/);
});
