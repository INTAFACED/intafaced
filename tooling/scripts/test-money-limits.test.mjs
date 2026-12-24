import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { localTestServiceEnvs, PLAN_SECRETS } from './local-test-stack.mjs';
import { testMoneyLimits } from './test-money-limits.mjs';

// project-state decision PR #5549: the beta loosens what only protects real money, and nothing else does by itself.
const ORIGIN = 'https://beta.example.com';
const NAMES = ['LOCAL_STACK_PUBLIC_ORIGIN', 'LOCAL_STACK_TEST_MONEY_LIMITS', 'LOCAL_STACK_USER_VENUE', 'LOCAL_STACK_TRADE_DEVELOPER_HOSTS'];
const before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
const put = (values) => {
  for (const name of NAMES) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
};
const stackWith = (values) => {
  put({ LOCAL_STACK_USER_VENUE: 'hl-testnet', ...values });
  return Object.fromEntries(localTestServiceEnvs(PLAN_SECRETS).map(({ name, env }) => [name, env]));
};
// The beta's own start blanks the stand-in hosts, which are nobody's address.
const BETA = { LOCAL_STACK_PUBLIC_ORIGIN: ORIGIN, LOCAL_STACK_TRADE_DEVELOPER_HOSTS: 'off' };
const ordinary = stackWith({});
const beta = stackWith(BETA);
const betaInFull = stackWith({ ...BETA, LOCAL_STACK_TEST_MONEY_LIMITS: 'off' });
after(() => put(before));

const waits = ({ bank, identity }) => [
  bank.BANK_OFFRAMP_COOLING_HOURS,
  bank.BANK_SPACE_UNLOCK_WAIT_HOURS,
  identity.IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS,
  identity.IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS,
];

test('a stack nobody can reach from outside keeps every wait and limit, and so does the beta with the switch off', () => {
  for (const stack of [ordinary, betaInFull]) {
    assert.deepEqual(waits(stack), ['24', '24', '20', '86400']);
    assert.equal(stack.trade.TRADE_AGENT_ACCOUNT_CEILING, '500');
  }
  assert.equal(betaInFull.trade.TRADE_DEVELOPER_HOSTS, undefined);
});

test('the beta waits for nothing, and its developer pages name its own address', () => {
  assert.deepEqual(waits(beta), ['0', '0', '0', '0']);
  assert.equal(beta.trade.TRADE_AGENT_ACCOUNT_CEILING, '100000');
  assert.deepEqual(JSON.parse(beta.trade.TRADE_DEVELOPER_HOSTS), { rest: { production: 'beta.example.com' } });
});

test('every loosened setting is one that its service already takes, so a misspelt name is found here', () => {
  const says = ['TRADE_DEVELOPER_BOT_POLICY'];
  for (const [service, env] of Object.entries(ordinary))
    for (const key of Object.keys(testMoneyLimits(service, ORIGIN, {}))) assert.ok(key in env || says.includes(key), `${service}: ${key}`);
});

test('a misspelt switch stops the start', () => {
  assert.throws(() => testMoneyLimits('bank', ORIGIN, { LOCAL_STACK_TEST_MONEY_LIMITS: 'no' }), /must be on or off/);
});
