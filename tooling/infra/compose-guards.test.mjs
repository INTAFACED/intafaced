// tooling-tests: always. It holds the settings the money services start with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const compose = readFileSync(fileURLToPath(new URL('../../docker-compose.apps.yml', import.meta.url)), 'utf8');

test('no service connects with a password compose cannot rotate', () => {
  assert.deepEqual(compose.match(/postgres:\/\/(svc_[a-z0-9_]+):\1@/g) ?? [], []);
});

test('the screening list reaches every service, not only the edge', () => {
  const start = compose.indexOf('x-service-env: &service-env');
  assert.ok(start >= 0, 'compose has the shared service settings');
  const block = compose.slice(start, compose.indexOf('\nx-', start + 1));
  for (const name of ['INTAFACED_SANCTIONS_REGIONS', 'INTAFACED_SANCTIONS_LIST_SOURCE'])
    assert.match(block, new RegExp(`\\n  ${name}: \\$\\{${name}:-\\}`));
});

test('svc-bank money-out step-up defaults to required', () => {
  assert.match(compose, /BANK_STEP_UP_MONEY_OUT:\s*\$\{BANK_STEP_UP_MONEY_OUT:-required\}/);
});
