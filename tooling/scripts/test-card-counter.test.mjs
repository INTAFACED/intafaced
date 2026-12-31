import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { READ_AT_START, betaPaths, stackSettings, stackEnv, BETA_SLOT } from '../beta/beta-host.mjs';
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';
import { slotPorts } from './local-test-facts.mjs';
import { allowCounter, counterSwitch, COUNTER } from './test-card-counter.mjs';

test('the ordinary test switch still refuses every public origin, including the beta', () => {
  const env = { LOCAL_STACK_TEST_CARD_ISSUER: 'on' };
  assert.equal(allowCounter({ origin: null, env }), false);
  assert.equal(allowCounter({ origin: null, env: {} }), false);
  for (const origin of [PUBLIC_ORIGIN, 'https://another.test', PUBLIC_ORIGIN + '.example.org'])
    assert.equal(allowCounter({ origin, env }), false);
});

test('only the named practice services in the beta checkout can use its separate switch', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'counter-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const paths = betaPaths(home);
  const { root, state, checkout: repo } = paths;
  for (const dir of [repo, state]) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(root, 'test-card-counter');
  assert.equal(counterSwitch(root), 'off');
  assert.equal(stackSettings(paths).LOCAL_STACK_BETA_CARD_COUNTER, undefined);
  fs.writeFileSync(file, 'on', { mode: 0o600 });
  assert.equal(counterSwitch(root), 'off');
  fs.writeFileSync(file, COUNTER + '\n');
  const env = stackEnv(paths, {}, false);
  assert.equal(env.LOCAL_STACK_BETA_CARD_COUNTER, COUNTER);
  const before = process.env;
  let bank;
  try {
    process.env = {
      ...before,
      LOCAL_STACK_SLOT: String(BETA_SLOT),
      LOCAL_STACK_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      LOCAL_STACK_USER_VENUE: 'hl-testnet',
    };
    const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
    bank = localTestServiceEnvs(PLAN_SECRETS).find((x) => x.name === 'bank').env;
  } finally {
    process.env = before;
  }
  // Other tests can load the stack's port constants before a beta slot is selected.
  const { stack, chain } = slotPorts(BETA_SLOT);
  const url = (port) => 'http://127.0.0.1:' + port;
  Object.assign(bank, {
    HTTP_PORT: String(stack.bank),
    NATS_URL: 'nats://127.0.0.1:' + stack.nats,
    DATABASE_URL: 'postgres://127.0.0.1:' + stack.postgres + '/intafaced_local_test',
    LEDGER_URL: url(stack.ledger),
    IDENTITY_URL: url(stack.identity),
    TRADE_URL: url(stack.trade),
    BANK_PAYIN_SIM_PAGE_URL: url(stack.bank),
    BANK_PAYIN_SIM_DELIVER_URL: url(chain.relay) + '/payin-deliver',
    BANK_PAYIN_SIM_RETURN_URL: url(stack.customer) + '/bank/ramps/new',
  });
  const args = { home, state, repo, origin: PUBLIC_ORIGIN, bank, env };
  assert.equal(allowCounter(args), true);
  for (const override of [
    { home: root },
    { repo: root },
    { state: root },
    { origin: PUBLIC_ORIGIN + '.other.test' },
    { origin: 'https://another.test' },
  ])
    assert.equal(allowCounter({ ...args, ...override }), false);
  for (const [name, value] of Object.entries({
    LOCAL_STACK_SLOT: '0',
    LOCAL_STACK_USER_VENUE: 'other',
    UNLISTED_OPTION: 'present',
    NODE_OPTIONS: 'other',
    HTTPS_PROXY: 'other',
    LOCAL_STACK_STATE: root,
    LOCAL_STACK_TEST_CARD_ISSUER: 'on',
    LOCAL_STACK_BETA_CARD_COUNTER: 'on',
    BANK_PARTNER_URL: 'https://example.test',
    RAIL_ISSUER_SECRET_FILE: 'other',
    PRIVATE_KEY: 'present',
    CHAIN_ID: '1',
  })) {
    assert.equal(allowCounter({ ...args, env: { ...env, [name]: value } }), false, name);
  }
  for (const [name, value] of Object.entries({
    UNLISTED_OPTION: 'present',
    ALL_PROXY: 'other',
    BANK_TEST_PARTNER: 'other',
    BANK_CARD_ISSUER: 'other',
    BANK_CARD_SIM_PARTNER_JSON: '{}',
    BANK_PARTNER_URL: 'https://example.test',
    BANK_PRIVATE_KEY: 'present',
    BANK_TEST_PAY_IN_RPC_URL: 'https://example.test',
    BANK_TEST_PAY_IN_CHAIN_ID: '1',
    RAIL_ISSUER_URL: url(stack.bank),
    APP_ENV: 'production',
    TRADE_URL: url(stack.ledger),
    DATABASE_URL: 'postgres://example.test/db',
  })) {
    assert.equal(allowCounter({ ...args, bank: { ...bank, [name]: value } }), false, name);
  }
  const localRepo = path.join(home, 'local'),
    localState = path.join(localRepo, 'state');
  fs.mkdirSync(localState, { recursive: true });
  const localEnv = {
    LOCAL_STACK_SLOT: '0',
    LOCAL_STACK_STATE: localState,
    LOCAL_STACK_USER_VENUE: 'practice',
    LOCAL_STACK_TEST_CARD_ISSUER: 'on',
  };
  const port = slotPorts(0);
  const localBank = {
    ...bank,
    LOCAL_STACK_SLOT: '0',
    LOCAL_STACK_STATE: localState,
    HTTP_PORT: String(port.stack.bank),
    NATS_URL: 'nats://127.0.0.1:' + port.stack.nats,
    DATABASE_URL: 'postgres://127.0.0.1:' + port.stack.postgres + '/intafaced_local_test',
    LEDGER_URL: url(port.stack.ledger),
    IDENTITY_URL: url(port.stack.identity),
    TRADE_URL: url(port.stack.trade),
    BANK_PAYIN_SIM_PAGE_URL: url(port.stack.bank),
    BANK_PAYIN_SIM_DELIVER_URL: url(port.chain.relay) + '/payin-deliver',
    BANK_PAYIN_SIM_RETURN_URL: url(port.stack.customer) + '/bank/ramps/new',
  };
  const local = { home, repo: localRepo, state: localState, bank: localBank, origin: null, env: localEnv };
  assert.equal(allowCounter(local), true);
  assert.equal(allowCounter({ ...local, bank: { ...localBank, APP_ENV: 'production' } }), false);
  assert.equal(allowCounter({ ...local, bank: { ...localBank, UNLISTED_OPTION: 'present' } }), false);
  assert.equal(allowCounter({ ...local, env: { ...localEnv, LOCAL_STACK_USER_VENUE: 'other' } }), false);
  assert.equal(allowCounter({ ...local, env: { ...localEnv, UNLISTED_OPTION: 'present' } }), false);
  assert.equal(allowCounter({ ...local, repo }), false);
  const data = path.join(state, 'data');
  fs.mkdirSync(data);
  const localKey = path.join(data, 'test-card-issuer.signing');
  fs.symlinkSync(file, localKey);
  assert.equal(allowCounter(args), false);
  fs.unlinkSync(localKey);
  assert.equal(allowCounter(args), true);
  fs.unlinkSync(file);
  assert.equal(allowCounter(args), false);
});

test('the host reads the counter rules afresh on a switch', () => {
  assert.ok(READ_AT_START.some((p) => path.basename(p) === 'test-card-counter.mjs'));
});
test('the test issuer follows the bank through stops, switches and settings changes', () => {
  const stack = fs.readFileSync(new URL('./local-test-stack.mjs', import.meta.url), 'utf8');
  const body = (name) => stack.split('function ' + name + '(')[1]?.split('\n}')[0] ?? '';
  for (const name of ['cmdStop', 'cmdSwitch', 'restartNames', 'healthTable']) assert.match(body(name), /test-card-issuer/, name);
  assert.doesNotMatch(body('cmdStart'), /if \(has\('bank'\)\) await startCardIssuer/);
});

test('a partial start retires a removed issuer and refreshes the old bank before any new work', async () => {
  const { reconcileCounter } = await import('./local-test-stack.mjs');
  const only = ['customer'];
  const stopped = [];
  await reconcileCounter(
    { bank: { APP_ENV: 'dev' }, only },
    { procs: () => ({ bank: { settings: 'previous' }, 'test-card-issuer': {} }), alive: Boolean, stop: async (name) => stopped.push(name) },
  );
  assert.deepEqual(stopped, ['test-card-issuer', 'bank']);
  assert.deepEqual(only, ['customer', 'bank']);
});
