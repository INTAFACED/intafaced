import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localTestServiceEnvs } from './local-test-stack.mjs';

const JOURNEYS = fileURLToPath(new URL('../../apps/customer/tests/real-app/', import.meta.url));

function agedServices() {
  const names = new Set();
  for (const file of readdirSync(JOURNEYS).filter((f) => f.endsWith('.mjs'))) {
    for (const m of readFileSync(`${JOURNEYS}${file}`, 'utf8').matchAll(/\bage(?:Record|Past)\(\s*'([a-z-]+)'/gu)) names.add(m[1]);
  }
  return [...names].sort();
}

test("each service a journey ages a record through opens the stack's TEST age door, and none starts as production", () => {
  const envs = new Map(localTestServiceEnvs().map((s) => [s.name, s.env]));
  const aged = agedServices();
  assert.ok(aged.includes('identity'), `J-identity-01 ages its confirmation requests through identity (found: ${aged.join(', ')})`);
  for (const name of aged) {
    assert.ok(envs.has(name), `${name} is aged by a journey but is not a stack service`);
    assert.equal(envs.get(name).TEST_AGE_DOOR, 'on', `${name} is aged by a journey, so the stack starts it with TEST_AGE_DOOR=on`);
  }
  for (const [name, env] of envs) {
    if (env.TEST_AGE_DOOR !== 'on') continue;
    assert.notEqual(String(env.NODE_ENV ?? '').toLowerCase(), 'production', `${name} opens the door, so it must not start as production`);
  }
});
