import path from 'node:path';
import { loadProfile } from '../owner-settings.mjs';
import { NAVIGATOR_SIGNER_URL, TEST_CHAIN_ID } from '../local-test-chain.mjs';
import { NOT_ASKED_AGAIN, shortWayIn } from '../short-way-in.mjs';

export const AGENTS_EMPTY_CATALOGUE_DB = 'intafaced_local_test_agents_empty';
export const agentsCatalogueOff = (env = process.env) => env.LOCAL_STACK_AGENTS_CATALOGUE === 'off';
export function onEmptyAgentsDb(url) {
  const u = new URL(url);
  u.pathname = `/${AGENTS_EMPTY_CATALOGUE_DB}`;
  return u.toString();
}

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/agents.json.`);
  return entry.value;
}

const withRoutingTable = (table) => (table === undefined ? {} : { AGENTS_ROUTING_TABLE: table });

function routingTable() {
  if (process.env.LOCAL_STACK_AGENTS_RATES === 'off') return undefined;
  const table = JSON.parse(testValue('AGENTS_ROUTING_TABLE'));
  return JSON.stringify({ ...table, routes: [...table.routes, JSON.parse(testValue('AGENTS_COACH_ROUTE'))] });
}

function engine(STATE) {
  return {
    AGENTS_PROVIDER: 'mock',
    AGENTS_MOCK_HOLD_FILE: path.join(STATE, 'agents-engine.hold'),
  };
}

function approvalTtl() {
  const choice = process.env.LOCAL_STACK_AGENTS_APPROVAL_TTL;
  if (choice === 'off') return {};
  return {
    AGENTS_APPROVAL_TTL_SECONDS: testValue(choice === 'short' ? 'AGENTS_APPROVAL_TTL_SECONDS_SHORT' : 'AGENTS_APPROVAL_TTL_SECONDS'),
  };
}

function paymentToken(chain) {
  if (!chain?.usdToken) return {};
  return {
    AGENTS_PAYMENT_RPC_URL: chain.rpcUrl,
    AGENTS_PAYMENT_CHAIN_ID: String(TEST_CHAIN_ID),
    AGENTS_PAYMENT_TOKEN_ADDRESS: chain.usdToken,
    AGENTS_PAYMENT_TOKEN_DECIMALS: '6',
  };
}

function navigatorTrading(chain) {
  if (process.env.LOCAL_STACK_AGENTS_NAVIGATOR_SIGNER === 'off') return {};
  if (!chain?.router || !chain.wrappedNative || !chain.navigatorPool) return {};
  return {
    AGENTS_NAVIGATOR_ONCHAIN_RPC_URL: chain.rpcUrl,
    AGENTS_NAVIGATOR_ONCHAIN_SENDER_URL: NAVIGATOR_SIGNER_URL,
    AGENTS_NAVIGATOR_ONCHAIN_MARKET: JSON.stringify({
      router: chain.router,
      spendToken: chain.wrappedNative,
      pools: [chain.navigatorPool],
      slippageBps: Number(testValue('AGENTS_NAVIGATOR_ONCHAIN_SLIPPAGE_BPS')),
    }),
  };
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, PUBLIC_ORIGIN, testChain }) => ({
  name: 'agents',
  rust: true,
  env: () => ({
    ...c('svc-agents', PORTS.agents),
    ...(shortWayIn(PUBLIC_ORIGIN) ? NOT_ASKED_AGAIN : {}),
    DATABASE_URL: agentsCatalogueOff() ? onEmptyAgentsDb(dbUrl('svc_agents', secrets)) : dbUrl('svc_agents', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    SUPPORT_URL: urlOf('support'),
    TRADE_URL: urlOf('trade'),
    PAY_URL: urlOf('pay'),
    BANK_URL: urlOf('bank'),
    AGENTS_FEE_ASSET_ID: testValue('AGENTS_FEE_ASSET_ID'),
    AGENTS_USAGE_WINDOW_MINUTES: testValue('AGENTS_USAGE_WINDOW_MINUTES'),
    AGENTS_METERING_ENABLED: testValue('AGENTS_METERING_ENABLED'),
    ...withRoutingTable(routingTable()),
    AGENTS_TIER_LAWS: testValue('AGENTS_TIER_LAWS'),
    ...(process.env.LOCAL_STACK_AGENTS_LOG_READ_REASONS === 'off' ? {} : { AGENTS_LOG_READ_REASONS: testValue('AGENTS_LOG_READ_REASONS') }),
    AGENTS_OPS_ACTIONS_LIMIT: testValue('AGENTS_OPS_ACTIONS_LIMIT'),
    AGENTS_REGISTRY_LIST_LIMIT: testValue('AGENTS_REGISTRY_LIST_LIMIT'),
    AGENTS_BACKGROUND_TEST_STEPS: testValue('AGENTS_BACKGROUND_TEST_STEPS'),
    AGENTS_BACKGROUND_STEP_MS: testValue('AGENTS_BACKGROUND_STEP_MS'),
    AGENTS_SESSION_RUN_MAX_STEPS: testValue('AGENTS_SESSION_RUN_MAX_STEPS'),
    AGENTS_RESEARCH_UNCERTAINTY_SCALE: testValue('AGENTS_RESEARCH_UNCERTAINTY_SCALE'),
    ...(process.env.LOCAL_STACK_AGENTS_POLICY_BASELINE === 'off' ? {} : { AGENTS_POLICY_BASELINE: testValue('AGENTS_POLICY_BASELINE') }),
    ...(process.env.LOCAL_STACK_AGENTS_TRANSCRIPT_RETENTION === 'off'
      ? {}
      : { AGENTS_TRANSCRIPT_RETENTION_DAYS: testValue('AGENTS_TRANSCRIPT_RETENTION_DAYS') }),
    AGENTS_OWN_TOKEN_LIFETIME_MINUTES: testValue('AGENTS_OWN_TOKEN_LIFETIME_MINUTES'),
    AGENTS_OWN_ASSISTANT_MODEL: testValue('AGENTS_OWN_ASSISTANT_MODEL'),
    ...(process.env.LOCAL_STACK_AGENTS_REVIEWER_MODEL === 'off' ? {} : { AGENTS_REVIEWER_MODEL: testValue('AGENTS_REVIEWER_MODEL') }),
    ...approvalTtl(),
    ...(process.env.LOCAL_STACK_AGENTS_NAVIGATOR_SIGNER === 'off'
      ? {}
      : { AGENTS_NAVIGATOR_ONCHAIN_SIGNER: testValue('AGENTS_NAVIGATOR_ONCHAIN_SIGNER') }),
    AGENTS_SCHEDULE_MIN_INTERVAL_MINUTES: testValue('AGENTS_SCHEDULE_MIN_INTERVAL_MINUTES'),
    AGENTS_SCHEDULE_DAILY_LIMIT: testValue('AGENTS_SCHEDULE_DAILY_LIMIT'),
    AGENTS_SCHEDULE_TICK_MS: testValue('AGENTS_SCHEDULE_TICK_MS'),
    AGENTS_SCHEDULE_WORKERS: testValue('AGENTS_SCHEDULE_WORKERS'),
    TEST_AGE_DOOR: 'on',
    ...engine(STATE),
    ...paymentToken(testChain?.() ?? null),
    ...navigatorTrading(testChain?.() ?? null),
    ...(process.env.LOCAL_STACK_AGENTS_IDENTITY === 'off' ? { IDENTITY_URL: 'http://127.0.0.1:9' } : {}),
  }),
});
