/**
 * The TEST account the look gate (tooling/ci/look-gate) renders every Customer room for, so a judge sees a signed-in
 * room with data instead of its sign-in or refuse state. Every answer is a wire fixture the screen tests already pin
 * (src/screens/<screen>/*.fixtures.mjs); nothing here is a live figure. A call this world does not answer is refused
 * as before (503 look_gate.no_services), so a room whose data has no fixture yet shows its own honest refuse state.
 *
 * To fill another room, add its calls below, from that screen's fixtures file:
 *   TRPC   `module:procedure` (`workItems.list` alone: every owner mounts it) -> (input) => wire data (the gate wraps it
 *          as tRPC's result)
 *   REST   a GET path under /api/v1/ (`ohlcv/*` takes the symbol) -> (arg) => wire JSON body
 * The gate calls each one with Date.now() at its frozen time; read the time only through Date.now(), never `new Date()`.
 * Then dispatch the look gate on the branch and add the changed rooms' baselines in their own commit.
 */
import {
  activityPage1,
  activityPage2,
  closedOrders,
  fills,
  openOrders,
  spaces,
  summary,
} from '../../src/features/money/screen/money.fixtures.mjs';
import { utcDay } from './clock.mjs';
import { helpCalls } from './help-fixtures.mjs';
import { helpArticleCalls } from './help-article-fixtures.mjs';
import {
  categoryPrefsEmail,
  channelsEmailSms,
  deliveriesEmail,
  inbox as notifyInbox,
  inboxPolicy,
  mutePrefs,
  targetsEmail,
} from '../../src/features/notifications/screen/notifications.fixtures.mjs';
import { alertList, balances, hourlyCandles, markets, tickers } from '../../src/shared/wire.fixtures.mjs';
import {
  apiKeys,
  developerKeyCalls,
  developerKeys,
  kyc,
  kycRecord,
  owner,
  passkeys,
  perks,
  rank,
  sessions,
} from '../../src/features/account/screen/account.fixtures.mjs';

/** Rooms a signed-in person never sees as themselves (they redirect or sign in), so they render signed out. */
export const SIGNED_OUT = ['/', '/login', '/register', '/reg', '/cannot-sign-in', '/recover-account', '/confirm-email'];

/** The view a first visit lands on (shared/preferences.ts), stated so a change of default is a visible baseline change. */
export const VIEW = { theme: 'dark' };

/** The TEST session `auth.refresh` answers at boot; it never reaches a service. */
export const session = (now) => ({
  userId: owner,
  accessToken: 'look-gate-test-token',
  expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
});

/** The product agents that open a session, each with the one task it runs. */
const TEST_AGENT_TASKS = {
  navigator: 'navigator.plan',
  support: 'support.draft',
  scanner: 'scanner.rank',
  merchant: 'merchant.watch',
  'copy-intel': 'copy_intel.read',
};
const TEST_OWN_AGENTS = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'TEST BTC helper' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'TEST ETH helper' },
  { id: '33333333-3333-4333-8333-333333333333', name: 'TEST price reader' },
];

export const TRPC = {
  // identity
  'identity:kyc.status': () => kyc('basic', [kycRecord()]),
  'identity:webauthn.list': () => passkeys(),
  'identity:rank.get': () => rank(),
  'identity:rank.perks': () => perks(),
  'identity:subAccounts.list': () => [],
  'identity:me': () => ({ userId: owner, handle: 'test_friend' }),
  'identity:listSessions': ({ userId = owner } = {}) => ({ ...sessions(), userId }),
  'identity:apiKeys.list': () => apiKeys(),
  'identity:developerKeys.list': () => developerKeys(),
  'identity:developerKeys.calls': (input) => developerKeyCalls(input),
  'identity:listOrgs': () => ({ orgs: [] }),
  'identity:developer.apiVersion.get': () => ({ version: null, setAt: null }),
  // Home's owner values and every owner's work list: an established account owes nothing.
  'ops:home.config': () => ({
    workListCap: 5,
    workListOrder: null,
    searchResultCap: null,
    noticeStripLimit: 3,
    recentActivityLimit: 3,
    revision: 1,
  }),
  'workItems.list': () => ({ items: [] }),
  'notify:notify.alerts': () => alertList(),
  // TEST: the status page (/status): what svc-notify answers a visitor, so its picture is judged with data.
  'notify:statusPage.read': () => testStatusPage(),
  'notify:statusPage.postmortems.published': () => [],
  'notify:statusPage.subscriptions.policy': () => ({
    email: null,
    sms: 'vendor.sms',
    push: 'vendor.push',
    challengeBits: 16,
    rateLimitSet: true,
  }),
  'notify:notify.statusFeed': () => testStatusFeed(),
  // The full list only (/status, /notice): Home's announcement strip asks by kind and stays as it was.
  'notify:notify.notices': (input = {}) => {
    if (input.kind) throw new Error('not answered here');
    return testNotices();
  },
  // support and the status page: what Help reads
  ...helpCalls(owner),
  ...helpArticleCalls(helpCalls(owner)),
  // notify: the screen tests' TEST inbox, owned by the TEST account, with email set up and confirmed and no number for texts yet (/notifications).
  'notify:notify.inboxPolicy': () => inboxPolicy,
  'notify:notify.unreadCount': () => ({ count: notifyInbox().filter((item) => !item.readAt).length }),
  'notify:notify.list': ({ limit = 20, unreadOnly = false } = {}) => {
    const rows = notifyInbox()
      .map((item) => ({ ...item, userId: owner }))
      .filter((item) => !unreadOnly || !item.readAt);
    return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
  },
  'notify:notify.channels': () => channelsEmailSms,
  'notify:notify.mutePrefs': () => mutePrefs,
  'notify:notify.targets': () => targetsEmail(),
  'notify:notify.categoryPrefs': () => categoryPrefsEmail(),
  'notify:notify.deliveries': () => deliveriesEmail(),
  // bank
  'bank:portfolio.summary': () => summary(),
  // TEST: what the fixture person held a week ago and now (src/features/money/screen/money.pw.mjs, J-portfolio-06 #3).
  'bank:portfolio.holdingsChange': (input = {}) => ({
    from: input.from,
    to: '2026-10-20T12:00:00.000Z',
    rows: [
      {
        assetId: 'BTC',
        startAmount: '0.05',
        endAmount: '0.1',
        change: '0.05',
        startPriceUsd: '65000',
        endPriceUsd: '67812.4',
        startValueUsd: '3250',
        endValueUsd: '6781.24',
      },
    ],
  }),
  'bank:spaces.list': () => spaces(),
  'bank:business.list': () => [],
  // The TEST account's money is not held at a partner, so Withdraw shows no partner holds (J-wallet-01 #3).
  'bank:partnerHolds': () => ({ held: false }),
  // The bank pages its history, filters it by kind and direction and cuts it at the limit, as Home's one-line reads ask.
  'bank:activity.list': (input = {}) => {
    const page = input.cursor ? activityPage2() : activityPage1();
    const items = page.items.filter(
      (item) => (!input.kind || input.kind.includes(item.kind)) && (!input.direction || item.direction === input.direction),
    );
    return { ...page, items: input.limit ? items.slice(0, input.limit) : items };
  },
  // quant: a new developer, as J-algo-dev-01 #1 starts: none of the three quick start steps done, no strategy saved,
  // none shared with them; the sharing ID is the TEST account's own id.
  'quant:quickStart': () => ({ strategy: false, backtest: false, paperRun: false }),
  'quant:studio.list': () => ({ strategies: [], nextCursor: null }),
  'quant:team.shared': ({ accountId = owner } = {}) => ({ accountId, strategies: [] }),
  'quant:studio.listDeleted': () => ({ strategies: [], nextCursor: null }),
  // The TEST plan the new developer runs under, its usage and its sandbox limits, as J-algo-dev-12 #4 sets them.
  'quant:quota.get': () => ({
    profile: 'TEST developer',
    source: 'default',
    resources: [
      ['strategies', '0', '3'],
      ['versions', '0', null],
      ['concurrent_runs', '0', '2'],
      ['paper_runs', '0', null],
      ['runs', '0', '5'],
      ['log_lines', '0', null],
      ['storage', '0', '10000000'],
      ['collaborators', '0', '2'],
      ['notifications', '0', null],
    ].map(([resource, used, limit]) => ({ resource, used, limit })),
    asOf: new Date(Date.now()).toISOString(),
  }),
  'quant:limits.get': () => ({
    profile: 'TEST developer',
    source: 'default',
    sandbox: [
      { limit: 'wall_clock_ms', value: '5000' },
      { limit: 'memory_bytes', value: '1000000' },
      { limit: 'output_bytes', value: '200000' },
    ],
    ceilings: { maxOps: '50000', maxSource: '8000' },
    asOf: new Date(Date.now()).toISOString(),
  }),
  'quant:tier.list': () => ({ current: { profile: 'TEST developer', source: 'default' }, tiers: [] }),
  'quant:template.list': () => ({ templates: [], nextCursor: null }),
  'quant:library.browse': () => ({ entries: [], nextCursor: null }),
  // The sandbox runs strategies; no exchange access is set up for them.
  'quant:sandbox.capabilities': () => ({
    isolate: 'wired',
    languages: ['javascript', 'typescript', 'python'],
    venueVault: 'unset',
    refuse: null,
  }),
  // The data room: one TEST market recorded for the last hour, with one ten-minute gap in its prices.
  'quant:lake.catalogue': () => {
    const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const dataset = (kind, gap) => ({
      kind,
      rows: 120,
      first: at(60),
      last: at(0),
      coverage: gap
        ? [
            { from: at(60), to: at(30) },
            { from: at(20), to: at(0) },
          ]
        : [{ from: at(60), to: at(0) }],
      gaps: gap ? [{ from: at(30), to: at(20) }] : [],
      latest: [],
    });
    return {
      captureSeconds: 30,
      retentionDays: 30,
      keptFrom: at(30 * 24 * 60),
      asOf: at(0),
      symbols: [
        { symbol: 'TEST-BTC-USDT', capturing: true, datasets: [dataset('tick', true), dataset('book', false), dataset('fill', false)] },
      ],
      source: 'INTAFACED exchange public market data',
    };
  },
  // protocol: the one TEST wallet the account connected; the venue account it owns is its trading account (row d115).
  'protocol:venueWallet.status': () => ({ connections: [venueConnection()] }),
  // agents: TEST person with three agents of their own, the product agents the stack stores, and today's log.
  'agents:agent.catalogue': () =>
    ['navigator', 'support', 'scanner', 'merchant', 'copy-intel', 'coach', 'portfolio'].map((agentId) => ({
      agentId,
      name: null,
      purpose: null,
      enabled: true,
      version: 1,
    })),
  'agents:agent.get': (input = {}) => testGuardrail(input.agentId),
  'agents:routes.list': () =>
    Object.values(TEST_AGENT_TASKS).map((task) => ({
      task,
      maxOutputTokens: 512,
      capability: 'complete',
      inputPerMillion: '1',
      outputPerMillion: '2',
      assetId: 'USDT',
      engine: 'sandbox',
      metered: true,
    })),
  'agents:own.list': () => TEST_OWN_AGENTS.map(testOwnAgent),
  'agents:own.sharedWithMe': () => [],
  'agents:own.status': (input = {}) => ({ status: input.id === TEST_OWN_AGENTS[1].id ? 'quarantined' : 'active' }),
  'agents:own.catalogue': () => ({
    templates: [
      { id: 'service-starter', tools: ['trade.quote', 'support.article.read'] },
      { id: 'blank', tools: [] },
    ],
    tools: [],
  }),
  'agents:analytics.summary': ({ from = today(), to = today() } = {}) => ({
    from,
    to,
    includesTest: false,
    totals: { sessions: 2, actions: 17, executed: 16, refused: 1, failed: 0, testRuns: null, spend: [] },
    days: [],
  }),
  'agents:log.mine': () => testAgentLog(),
  'agents:log.count': () => ({ total: testAgentLog().length }),
  'agents:session.selected': () => null,
  // pay: a personal account with no business yet (matches `bank:business.list: () => []`), so business rooms show their
  // no-business state with one "Open a business account" menu entry and `/pay/onboarding` opens on the first setup step.
  'pay:merchant.myAccess': () => ({ memberships: [] }),
  'pay:merchant.me': () => null,
};

export const REST = {
  // TEST: each market's mode as the desk reads it (/status's Trading modes): every one open, so no other room's list changes.
  markets: () => markets.map((m) => ({ ...m, lifecycle: { state: 'OPEN', observedAt: ago(1) } })),
  tickers: () => tickers(),
  'account/balance': () => balances(),
  'ohlcv/*': (symbol) => hourlyCandles(symbol),
  'account/trades': () => fills(),
  'orders/open': () => openOrders(),
  'orders/closed': () => closedOrders(),
  'venue/status': () => ({ enabled: false }),
  // TEST: two of the person's agents trade a sub-account under an allowance, and their own assistant has one account.
  [`venue/own-agents/${TEST_OWN_AGENTS[0].id}/allowances`]: () => ({ allowances: [testAllowance('a', '12.4', '20')] }),
  [`venue/own-agents/${TEST_OWN_AGENTS[1].id}/allowances`]: () => ({ allowances: [testAllowance('b', '10', '10')] }),
  [`venue/own-agents/${TEST_OWN_AGENTS[2].id}/allowances`]: () => ({ allowances: [] }),
  'venue/agent-accounts': () => ({ accounts: [testAgentAccount()] }),
  'venue/agent-accounts/connections': () => ({
    // The account's own agent key, "My assistant" (account.fixtures.mjs).
    connections: [
      {
        keyId: developerKeys().keys.find((one) => one.kind === 'agent').id,
        accountId: 'test-agent-account-1',
        subAccount: `0x${'51be'.repeat(10)}`,
      },
    ],
    revokesWaiting: [],
  }),
  'venue/agent-accounts/terms': () => ({
    ceiling: '1000',
    asset: 'USDC',
    agentPermission: { venue: 'TEST venue', reach: 'own_account_only' },
  }),
  // TEST: what the venue reports in that trading account, so Home's Get started has its money step done.
  'venue/balances': () => ({
    venueId: 'test-venue',
    asOf: new Date(Date.now()).toISOString(),
    value: [{ asset: 'USDC', free: '25', locked: '0', total: '25' }],
  }),
};

/**
 * The REST reads the TEST account's deployment refuses, each with its typed answer: the venue door is off here, so the
 * venue's market states refuse as off and the Markets list and /status read their own markets (J-cex-spot-14 #1 #2).
 */
export const REST_REFUSED = {
  'venue/market-states': {
    status: 404,
    json: { code: 'NotFound', message: 'the user-venue door is off on this deployment', intafacedCode: 'trade.user_venue_off' },
  },
  'venue/chart-markets': {
    status: 404,
    json: { code: 'NotFound', message: 'the user-venue door is off on this deployment', intafacedCode: 'trade.user_venue_off' },
  },
  'venue/analytics': {
    status: 404,
    json: { code: 'NotFound', message: 'the user-venue door is off on this deployment', intafacedCode: 'trade.user_venue_off' },
  },
};

/** The TEST wallet's connection, as svc-protocol records it: live for a month from the frozen time, never holding a key. */
function venueConnection() {
  const now = Date.now();
  return {
    address: '0x00000000000000000000000000000000000000a1',
    chainId: 84532,
    connectedAt: new Date(now - 86_400_000).toISOString(),
    expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
    status: 'live',
    holdsKey: false,
  };
}

const today = () => utcDay(Date.now());
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

function testOwnAgent({ id, name }) {
  return {
    id,
    template: 'service-starter',
    name,
    instructions: 'TEST',
    tools: ['trade.quote'],
    perSessionCap: '1',
    version: 1,
    state: 'published',
    findings: [],
    createdAt: ago(3 * 24 * 60),
    updatedAt: ago(60),
  };
}

function testAllowance(id, left, amount) {
  return {
    allowanceId: `test-allowance-${id}`,
    status: 'active',
    subAccount: `0x${`51b${id}`.repeat(10)}`,
    asset: 'USDC',
    amount,
    left,
    period: 'day',
    endsAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    agentAddress: `0x${'a1'.repeat(20)}`,
    permissionOnVenue: true,
    agentKeyHeld: true,
    next: null,
    test: true,
  };
}

function testAgentAccount() {
  return {
    accountId: 'test-agent-account-1',
    status: 'open',
    owner: `0x${'a1'.repeat(20)}`,
    subAccount: `0x${'51be'.repeat(10)}`,
    name: 'Agent account 1',
    asset: 'USDC',
    cap: '200',
    room: '50',
    balances: { value: [{ asset: 'USDC', total: '168.42' }] },
    next: null,
    test: true,
  };
}

function testGuardrail(agentId) {
  const task = TEST_AGENT_TASKS[agentId];
  if (!task) return null;
  const tool = (name, shape) => ({
    name,
    module: name.split('.')[0],
    mode: 'read',
    requiresApproval: false,
    maxCallsPerSession: null,
    refusals: ['agents.tool_call_limit', 'agents.action_limit'],
    shape,
  });
  return {
    agentId,
    version: 1,
    enabled: true,
    tools: [
      tool('trade.quote', { input: { marketId: 'string' }, output: { marketId: 'string', last: 'decimal', asOf: 'instant' } }),
      tool('identity.session.read', null),
    ],
    capacityMode: 'research_only',
    limits: {
      maxActionsPerSession: 50,
      maxOutputTokensPerCall: 512,
      maxSpendPerSession: agentId === 'support' ? '0.5' : '1',
      allowedModules: ['trade', 'identity'],
      allowedTasks: [task],
    },
    engine: 'sandbox',
    metered: true,
    eligibility: { rule: 'none', eligible: true, reason: null, code: null, yourPlan: 'basic' },
  };
}

/** Today's TEST actions, newest first: two agents of the person's own and one product agent, one of them refused. */
function testAgentLog() {
  const row = (n, minutes, agentId, kind, status, rest = {}) => ({
    id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${n}`,
    sessionId: `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${n}`,
    agentId,
    sequence: n,
    kind,
    status,
    tool: null,
    task: null,
    model: null,
    inputTokens: '0',
    outputTokens: '0',
    cost: '0',
    refusalCode: null,
    messageKey: 'agents.log',
    messageParams: {},
    occurredAt: ago(minutes),
    ...rest,
  });
  return [
    row(5, 4, TEST_OWN_AGENTS[0].id, 'tool_call', 'executed', { tool: 'trade.quote' }),
    row(4, 22, TEST_OWN_AGENTS[0].id, 'tool_call', 'refused', { tool: 'trade.quote', refusalCode: 'agents.tool_call_limit' }),
    row(3, 51, 'navigator', 'completion', 'executed', { task: 'navigator.plan', inputTokens: '120', outputTokens: '80', cost: '0.00028' }),
    row(2, 52, 'navigator', 'session_open', 'executed'),
    row(1, 90, TEST_OWN_AGENTS[2].id, 'session_open', 'executed'),
  ];
}

const TEST_COMPONENTS = [
  ['trading-desk', 'Trading desk', [14, 47]],
  ['order-placement', 'Order placement', [9, 47, 73]],
  ['market-data', 'Market data', []],
  ['money-moves', 'Deposits and withdrawals', [22, 61, 75]],
  ['wallet', 'Wallet and passkeys', [0, 20, 74]],
  ['api', 'API and streams', [61]],
  ['spending', 'Spending account', [13, 14, 85]],
  ['email', 'Email updates', [42, 66]],
];
const TEST_INCIDENT = '7e57a11d-0000-4000-8000-000000000001';

/** TEST: eight components, each with 90 days of worst-of-day readings; a few days carry a fault. */
function testStatusPage() {
  const now = Date.now();
  const days = (faults) =>
    Array.from({ length: 90 }, (_, i) => ({
      date: utcDay(now - (89 - i) * 86_400_000),
      state: faults.includes(i) ? (i % 2 ? 'partial_outage' : 'degraded') : 'operational',
    }));
  return {
    asOf: ago(1),
    revision: 3,
    settings: { componentCap: 20, stalenessSeconds: 300, uptimeDays: 90, challengeBits: 16, subscribeRatePerHour: 5 },
    overall: 'operational',
    components: TEST_COMPONENTS.map(([id, name, faults]) => ({
      id,
      name,
      group: null,
      source: null,
      state: 'operational',
      basis: 'reading',
      reading: { state: 'operational', observedAt: ago(1), source: 'TEST probe' },
      incidentId: null,
      uptime: days(faults),
    })),
    incidents: [
      {
        id: TEST_INCIDENT,
        title: 'Slow order updates on ETH-USDT',
        impact: 'minor',
        components: ['order-placement'],
        openedAt: ago(3 * 1440 + 20 * 60),
        resolvedAt: ago(3 * 1440 + 19 * 60),
        updates: [
          {
            id: 'u1',
            body: 'Fills reached the desk up to 40 s late. Orders were placed on time.',
            impact: 'minor',
            publishedAt: ago(3 * 1440 + 20 * 60),
            resolves: false,
          },
          {
            id: 'u2',
            body: 'The venue fixed its stream. We are watching it.',
            impact: 'minor',
            publishedAt: ago(3 * 1440 + 19 * 60 + 38),
            resolves: false,
          },
          {
            id: 'u3',
            body: 'Order updates are on time again. No order was lost.',
            impact: 'none',
            publishedAt: ago(3 * 1440 + 19 * 60),
            resolves: true,
          },
        ],
      },
    ],
  };
}

/** TEST: one window to come and one done, as the status feed lists them. */
function testStatusFeed() {
  const now = Date.now();
  const at = (minutes) => new Date(now + minutes * 60_000).toISOString();
  return {
    asOf: ago(1),
    components: [],
    incidents: [],
    maintenance: [
      { id: 'test-maint-1', title: 'Venue testnet upgrade', components: ['api'], startsAt: at(2 * 1440 + 840), endsAt: at(2 * 1440 + 870) },
      {
        id: 'test-maint-2',
        title: 'Passkey provider update',
        components: ['console'],
        startsAt: at(-4 * 1440),
        endsAt: at(-4 * 1440 + 20),
      },
    ],
    history: { basis: 'incident_notices_only', days: [] },
  };
}

/** TEST: three published notices (an announcement, a breaking change and a market note). */
function testNotices() {
  const notice = (n, kind, title, body, minutesAgo, category) => ({
    id: `7e57a11d-0000-4000-8000-00000000010${n}`,
    kind,
    title,
    body,
    status: 'published',
    publishedAt: ago(minutesAgo),
    startsAt: null,
    endsAt: null,
    version: 1,
    asset: null,
    network: null,
    phase: null,
    changelog: null,
    category,
    audience: 'everyone',
  });
  return [
    notice(1, 'announcement', 'TEST: A new fee schedule', 'TEST notice.', 2 * 1440, { id: 'fees', name: 'Fees' }),
    notice(2, 'announcement', 'TEST: The balances event is renamed', 'TEST notice.', 7 * 1440, { id: 'api', name: 'API' }),
    notice(3, 'announcement', 'TEST: Tokenised equities keep market hours', 'TEST notice.', 10 * 1440, { id: 'markets', name: 'Markets' }),
  ];
}
