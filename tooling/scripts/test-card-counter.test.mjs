import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { betaPaths, stackSettings, stackEnv, BETA_SLOT } from '../beta/beta-host.mjs';
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';
import { slotPorts } from './local-test-facts.mjs';
import { allowCounter, counterSwitch, COUNTER } from './test-card-counter.mjs';

test('the ordinary test switch still refuses every public origin, including the beta', () => {
  const env = { LOCAL_STACK_TEST_CARD_ISSUER: 'on' };
  assert.equal(allowCounter({ origin: null, env }), true);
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
