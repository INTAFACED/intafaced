import path from 'node:path';
import { loadProfile } from '../owner-settings.mjs';
import { NAVIGATOR_SIGNER_URL, TEST_CHAIN_ID } from '../local-test-chain.mjs';

/**
 * The stack's empty-catalogue profile: `LOCAL_STACK_AGENTS_CATALOGUE=off` on a start or restart of agents runs svc-agents
 * on a database of its own, made new on each such start: svc-agents' migrations, then, once the service is up, every
 * agent its boot stored taken out again, so the stored catalogue holds none (local-test-stack.mjs
 * resetAgentsEmptyCatalogue, emptyAgentsCatalogue). Agents can then be seen with none published (J-agents-01 #1) while
 * the shared stack's agents stay where they are. The stack records which database agents runs on, and a start that wants
 * the other one restarts agents onto it.
 */
export const AGENTS_EMPTY_CATALOGUE_DB = 'intafaced_local_test_agents_empty';
export const agentsCatalogueOff = (env = process.env) => env.LOCAL_STACK_AGENTS_CATALOGUE === 'off';
/** `url` with its database name replaced by the empty-catalogue database's; the role, password, host, port and query stay. */
export function onEmptyAgentsDb(url) {
  const u = new URL(url);
  u.pathname = `/${AGENTS_EMPTY_CATALOGUE_DB}`;
  return u.toString();
}

/** One labelled TEST value from this service's profile file; a missing one names the file instead of a bare TypeError. */
function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/agents.json.`);
  return entry.value;
}

/**
 * The TEST routing table, with the TEST Coach route appended (RC-agents-02). `LOCAL_STACK_AGENTS_COACH_ROUTE=off` on a
 * start or restart leaves the Coach with no model, so its "engine unavailable" refusal can be seen.
 * `LOCAL_STACK_AGENTS_RATES=off` leaves the table blank instead.
 */
/** The routing table as the service's env entry, or nothing when the stack's TEST rates are off. */
const withRoutingTable = (table) => (table === undefined ? {} : { AGENTS_ROUTING_TABLE: table });

function routingTable() {
  // `LOCAL_STACK_AGENTS_RATES=off` publishes no routing table, as production runs until the owner sets the rates: the
  // service serves its default routes priced at nothing, and every run refuses agents.price_unset (J-agents-02 #7).
  if (process.env.LOCAL_STACK_AGENTS_RATES === 'off') return undefined;
  const table = JSON.parse(testValue('AGENTS_ROUTING_TABLE'));
  if (process.env.LOCAL_STACK_AGENTS_COACH_ROUTE === 'off') return JSON.stringify(table);
  return JSON.stringify({ ...table, routes: [...table.routes, JSON.parse(testValue('AGENTS_COACH_ROUTE'))] });
}

/**
 * The engine live runs use. By default the service's deterministic stand-in engine, which /ready and every route report
 * as "sandbox": no model provider is connected on a test stack and no real inference runs.
 * `LOCAL_STACK_AGENTS_SANDBOX_ENGINE=off` on a start or restart makes the stack a live-engine deployment instead (J-agents-04
 * #1): the HTTP model adapter, which every route reports as "live", pointed at a TEST address nothing answers at, with a
 * TEST key. No model vendor is reached and nothing is spent: every live run fails at the engine, so a test run that
 * still answers proves it never asked the live engine.
 * `LOCAL_STACK_AGENTS_UPSTREAM_URL` (a loopback address only) points that adapter at a TEST engine a journey runs itself,
 * so a run on the live adapter is answered and the journey sees what reached it (J-agents-20 #4). Nothing else is accepted.
 */
function upstreamUrl() {
  const url = process.env.LOCAL_STACK_AGENTS_UPSTREAM_URL;
  if (!url) return 'http://127.0.0.1:9';
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(url)) {
    throw new Error(`LOCAL_STACK_AGENTS_UPSTREAM_URL must be a TEST loopback address (http://127.0.0.1:<port>), not ${url}`);
  }
  return url;
}

function engine(STATE) {
  if (process.env.LOCAL_STACK_AGENTS_SANDBOX_ENGINE === 'off') {
    return {
      AGENTS_PROVIDER: 'upstream',
      AGENTS_UPSTREAM_BASE_URL: upstreamUrl(),
      AGENTS_UPSTREAM_API_KEY: 'TEST',
      AGENTS_UPSTREAM_TIMEOUT_MS: '1000',
    };
  }
  return {
    AGENTS_PROVIDER: 'mock',
    // While this file exists the stand-in engine parks each completion before it answers, so a journey can read the
    // service's own record of a run the engine has not answered yet (J-agents-01 #5). Absent, it answers at once.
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

/**
 * The payment token a wallet payment method is checked against (J-agents-02 #4): with the stack's LOCAL TEST chain
 * (tooling/scripts/local-test-chain.mjs, chain id 84532) its gate, and the seeded TEST USD token at its fixed address
 * with its 6 decimals (services/svc-protocol/scripts/seed-test-chain.ts). TEST only, never a real chain or token. With no
 * chain the four stay blank, as in production until the owner sets them, so a run of an agent whose payment method is a
 * wallet refuses agents.funds_unread (payment_token_unset).
 */
function paymentToken(chain) {
  if (!chain?.usdToken) return {};
  return {
    AGENTS_PAYMENT_RPC_URL: chain.rpcUrl,
    AGENTS_PAYMENT_CHAIN_ID: String(TEST_CHAIN_ID),
    AGENTS_PAYMENT_TOKEN_ADDRESS: chain.usdToken,
    AGENTS_PAYMENT_TOKEN_DECIMALS: '6',
  };
}

/**
 * Where the Navigator trades inside the cap a person signed for its session key (J-agents-19 #4), on the stack's TEST
 * chain: its node, its TEST signer (local-test-chain.mjs /navigator, the Navigator's TEST key address impersonated on
 * anvil; svc-agents holds no key) and its market, the seeded router and the TEST WETH/B pool, spending wrapped TEST ETH,
 * which the cap in TEST ETH measures one for one. With no chain, or with the signer off, all three stay blank, as in
 * production, and a trade ask refuses by name.
 */
export function navigatorTrading(chain) {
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

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, testChain }) => ({
  name: 'agents',
  // The Rust binary (crates/svc-agents), built by the stack (ensureRustBinaries); it applies its own migrations
  // (`svc-agents migrate`).
  rust: true,
  env: () => ({
    ...c('svc-agents', PORTS.agents),
    DATABASE_URL: agentsCatalogueOff() ? onEmptyAgentsDb(dbUrl('svc_agents', secrets)) : dbUrl('svc_agents', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    ACADEMY_URL: urlOf('academy'),
    SUPPORT_URL: urlOf('support'),
    TRADE_URL: urlOf('trade'),
    PAY_URL: urlOf('pay'),
    BANK_URL: urlOf('bank'),
    // LOCAL TEST only, the labelled values in tooling/profiles/test-owner-values/agents.json. Metered at TEST rates, so
    // a run charges TEST USDT through the ledger (OWNER 107). Production leaves the rates blank, and every run refuses
    // agents.price_unset before the engine.
    AGENTS_FEE_ASSET_ID: testValue('AGENTS_FEE_ASSET_ID'),
    AGENTS_USAGE_WINDOW_MINUTES: testValue('AGENTS_USAGE_WINDOW_MINUTES'),
    AGENTS_METERING_ENABLED: testValue('AGENTS_METERING_ENABLED'),
    ...withRoutingTable(routingTable()),
    // LOCAL TEST tier law of the scanner, navigator and support doors (owner decision); production leaves it blank and each
    // door refuses tier_law_blank. The tier itself is always the signed principal's.
    AGENTS_TIER_LAWS: testValue('AGENTS_TIER_LAWS'),
    // LOCAL TEST operator log values (J-agents-15). `LOCAL_STACK_AGENTS_LOG_READ_REASONS=off` or
    // `LOCAL_STACK_AGENTS_TRANSCRIPT_RETENTION=off` on a start or restart leaves that value blank, so a journey proves
    // its refusal (agents.log_read_reason_unset, agents.transcript_retention_unset) and its restore.
    // `LOCAL_STACK_AGENTS_TEMPLATES=off` offers only "Start blank" (J-agents-03 #1); otherwise every built-in template.
    ...(process.env.LOCAL_STACK_AGENTS_TEMPLATES === 'off' ? { AGENTS_OWN_TEMPLATES: 'blank' } : {}),
    ...(process.env.LOCAL_STACK_AGENTS_LOG_READ_REASONS === 'off' ? {} : { AGENTS_LOG_READ_REASONS: testValue('AGENTS_LOG_READ_REASONS') }),
    AGENTS_OPS_ACTIONS_LIMIT: testValue('AGENTS_OPS_ACTIONS_LIMIT'),
    // LOCAL TEST page size of the operator fleet registry (J-agents-14).
    AGENTS_REGISTRY_LIST_LIMIT: testValue('AGENTS_REGISTRY_LIST_LIMIT'),
    // LOCAL TEST background test runs of an own agent, slow enough to be quarantined mid-run (J-agents-14 #3).
    AGENTS_BACKGROUND_TEST_STEPS: testValue('AGENTS_BACKGROUND_TEST_STEPS'),
    AGENTS_BACKGROUND_STEP_MS: testValue('AGENTS_BACKGROUND_STEP_MS'),
    AGENTS_SESSION_RUN_MAX_STEPS: testValue('AGENTS_SESSION_RUN_MAX_STEPS'),
    // LOCAL TEST uncertainty scale of a Navigator research answer (J-agents-10 #4); production leaves it blank and an answer
    // about a market refuses agents.uncertainty_scale_unset before the engine.
    AGENTS_RESEARCH_UNCERTAINTY_SCALE: testValue('AGENTS_RESEARCH_UNCERTAINTY_SCALE'),
    // LOCAL TEST managed baseline for own agents' tools (J-agents-05 #1). `LOCAL_STACK_AGENTS_POLICY_BASELINE=off` leaves
    // it blank, so every own-agent tool call refuses agents.baseline_value_unset.
    ...(process.env.LOCAL_STACK_AGENTS_POLICY_BASELINE === 'off' ? {} : { AGENTS_POLICY_BASELINE: testValue('AGENTS_POLICY_BASELINE') }),
    ...(process.env.LOCAL_STACK_AGENTS_TRANSCRIPT_RETENTION === 'off'
      ? {}
      : { AGENTS_TRANSCRIPT_RETENTION_DAYS: testValue('AGENTS_TRANSCRIPT_RETENTION_DAYS') }),
    // LOCAL TEST own-agent token lifetime (J-agents-03 #5) and drafting assistant on the TEST engine (J-agents-03 #6).
    // `LOCAL_STACK_AGENTS_TOKEN_LIFETIME=off` or `LOCAL_STACK_AGENTS_ASSISTANT_MODEL=off` on a start or restart leaves that
    // value blank, so a journey sees agents.identity.lifetime_unset or the owner.decision notice, and its restore.
    ...(process.env.LOCAL_STACK_AGENTS_TOKEN_LIFETIME === 'off'
      ? {}
      : { AGENTS_OWN_TOKEN_LIFETIME_MINUTES: testValue('AGENTS_OWN_TOKEN_LIFETIME_MINUTES') }),
    ...(process.env.LOCAL_STACK_AGENTS_ASSISTANT_MODEL === 'off'
      ? {}
      : { AGENTS_OWN_ASSISTANT_MODEL: testValue('AGENTS_OWN_ASSISTANT_MODEL') }),
    // LOCAL TEST automatic reviewer on the TEST engine (J-agents-05 #7). `LOCAL_STACK_AGENTS_REVIEWER_MODEL=off` on a
    // restart leaves it blank, so a journey sees the owner.decision notice and every call going to the person.
    ...(process.env.LOCAL_STACK_AGENTS_REVIEWER_MODEL === 'off' ? {} : { AGENTS_REVIEWER_MODEL: testValue('AGENTS_REVIEWER_MODEL') }),
    // LOCAL TEST wait of a held own-agent call (J-agents-05 #5 #6). `LOCAL_STACK_AGENTS_APPROVAL_TTL=off` on a start or
    // restart leaves it blank (holding refuses agents.approval.ttl_unset); `=short` uses the short TEST wait, so a journey
    // can watch a request expire.
    ...approvalTtl(),
    // LOCAL TEST public address of the Navigator's on-chain signer (J-agents-19): the session key a person grants on the
    // stack's TEST chain. An address only, never a key. `LOCAL_STACK_AGENTS_NAVIGATOR_SIGNER=off` on a start or restart
    // leaves it blank, so the on-chain panel shows the rail.crypto notice.
    ...(process.env.LOCAL_STACK_AGENTS_NAVIGATOR_SIGNER === 'off'
      ? {}
      : { AGENTS_NAVIGATOR_ONCHAIN_SIGNER: testValue('AGENTS_NAVIGATOR_ONCHAIN_SIGNER') }),
    // LOCAL TEST schedules of own agents (J-agents-07 #1 to #4): the owner's cadence values, and two due-run workers waking
    // together every tick. Production leaves all four blank until the owner sets them: a new schedule refuses
    // agents.schedule_cadence_unset and nothing runs on a clock.
    AGENTS_SCHEDULE_MIN_INTERVAL_MINUTES: testValue('AGENTS_SCHEDULE_MIN_INTERVAL_MINUTES'),
    AGENTS_SCHEDULE_DAILY_LIMIT: testValue('AGENTS_SCHEDULE_DAILY_LIMIT'),
    AGENTS_SCHEDULE_TICK_MS: testValue('AGENTS_SCHEDULE_TICK_MS'),
    AGENTS_SCHEDULE_WORKERS: testValue('AGENTS_SCHEDULE_WORKERS'),
    // The TEST age door (packages/service-kit test-age.ts, crates/svc-agents/src/own/test_age.rs): a journey ages a
    // cancelled schedule past when its next occurrence would have been due instead of waiting the interval out
    // (J-agents-07 #4). svc-agents refuses to start with it outside APP_ENV dev/test or under NODE_ENV=production.
    TEST_AGE_DOOR: 'on',
    ...engine(STATE),
    ...paymentToken(testChain?.() ?? null),
    ...navigatorTrading(testChain?.() ?? null),
    // `LOCAL_STACK_AGENTS_IDENTITY=off` on a restart points this service's identity reads at a TEST address nothing
    // answers at, so identity is unavailable to it and a decision that needs the owner's account fails closed
    // (J-agents-05 #6). Sign-in and every other service keep the real identity service.
    ...(process.env.LOCAL_STACK_AGENTS_IDENTITY === 'off' ? { IDENTITY_URL: 'http://127.0.0.1:9' } : {}),
  }),
});
