import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateServiceTransition } from '../src/servicealerts.mjs';

test('service alerts fire on stop and recovery transitions only', () => {
  const down = evaluateServiceTransition({ nginx: 'running', mariadb: 'running' }, { nginx: 'stopped', mariadb: 'running' });
  assert.equal(down.length, 1);
  assert.equal(down[0].service, 'nginx');
  assert.equal(down[0].severity, 'danger');
  const up = evaluateServiceTransition({ nginx: 'stopped' }, { nginx: 'running' });
  assert.equal(up[0].severity, 'ok');
  assert.equal(evaluateServiceTransition({ nginx: 'running' }, { nginx: 'running' }).length, 0);
  assert.equal(evaluateServiceTransition({}, { nginx: 'stopped' }).length, 0);
});
