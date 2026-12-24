import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { localTestServiceEnvs, PLAN_SECRETS } from './local-test-stack.mjs';
import { outerLoginKey } from './short-way-in.mjs';

// project-state decision PR #5549, point 6, and project-state decision PR #5589: the beta takes the short way in, and nothing else does by itself.
const NAMES = ['LOCAL_STACK_PUBLIC_ORIGIN', 'LOCAL_STACK_SHORT_WAY_IN', 'LOCAL_STACK_USER_VENUE'];
const before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
const put = (values) => {
  for (const name of NAMES) {
    const value = values[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
};
const shortcuts = () => {
  const found = {};
  for (const { name, env } of localTestServiceEnvs(PLAN_SECRETS))
    for (const [key, value] of Object.entries(env)) if (key.startsWith('INTAFACED_BETA_SHORTCUT_')) (found[name] ??= {})[key] = value;
  return found;
};

beforeEach(() => put({ LOCAL_STACK_USER_VENUE: 'hl-testnet' }));
afterEach(() => put(before));

test('a stack nobody can reach from outside asks everything', () => {
  assert.deepEqual(shortcuts(), {});
});

test('the beta remembers a browser for weeks, signs in whoever passed its login and asks no code, question, passkey, ID or second confirmation', () => {
  process.env.LOCAL_STACK_PUBLIC_ORIGIN = 'https://beta.example.com';
  const { identity, ...others } = shortcuts();
  const { INTAFACED_BETA_SHORTCUT_OUTER_LOGIN_KEY: key, INTAFACED_BETA_SHORTCUT_TEST_PERSON: person, ...days } = identity;
  assert.deepEqual(days, {
    INTAFACED_BETA_SHORTCUT_REMEMBER_DAYS: '90',
    INTAFACED_BETA_SHORTCUT_LEVEL: 'full',
    INTAFACED_BETA_SHORTCUT_NEW_DEVICE: 'trusted',
  });
  assert.equal(key, outerLoginKey(PLAN_SECRETS), 'the front signs with the key svc-identity reads');
  assert.notEqual(key, outerLoginKey({ ...PLAN_SECRETS, internal: 'another stack' }), 'a ticket of one stack opens nothing on another');
  assert.match(JSON.parse(person).legalName, /^TEST /);
  assert.deepEqual(others, {
    protocol: { INTAFACED_BETA_SHORTCUT_REMEMBER_DAYS: '90', INTAFACED_BETA_SHORTCUT_TEST_WALLET: 'no-passkey' },
    trade: { INTAFACED_BETA_SHORTCUT_REMEMBER_DAYS: '90', INTAFACED_BETA_SHORTCUT_CONFIRM: 'skip' },
    bank: { INTAFACED_BETA_SHORTCUT_CONFIRM: 'skip' },
    agents: { INTAFACED_BETA_SHORTCUT_CONFIRM: 'skip' },
    p2p: { INTAFACED_BETA_SHORTCUT_CONFIRM: 'skip' },
  });
});

test('one setting brings the full way back on the beta, and a misspelt one stops the start', () => {
  process.env.LOCAL_STACK_PUBLIC_ORIGIN = 'https://beta.example.com';
  process.env.LOCAL_STACK_SHORT_WAY_IN = 'off';
  assert.deepEqual(shortcuts(), {});
  process.env.LOCAL_STACK_SHORT_WAY_IN = 'no';
  assert.throws(shortcuts, /LOCAL_STACK_SHORT_WAY_IN must be on or off/);
});
