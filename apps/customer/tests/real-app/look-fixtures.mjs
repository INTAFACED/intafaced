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
import { valueOverTime } from '../demo-world/value-over-time.mjs';
import { DAY, utcDay } from './clock.mjs';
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
  securityRoom,
  settled,
} from '../../src/features/account/screen/account.fixtures.mjs';
import * as p2p from '../../src/features/pay/p2p-board/p2p.fixtures.mjs';
import { supportCalls } from '../../src/features/more/support.fixtures.mjs';

/** Rooms a signed-in person never sees as themselves (they redirect or sign in), so they render signed out. */
export const SIGNED_OUT = ['/', '/login', '/register', '/reg', '/cannot-sign-in', '/recover-account', '/confirm-email', '/findPwd'];

/** The view a first visit lands on (shared/preferences.ts), stated so a change of default is a visible baseline change. */
export const VIEW = { theme: 'dark' };

/** The TEST session `auth.refresh` answers at boot; it never reaches a service. */
export const session = (now) => ({
  userId: owner,
  accessToken: 'look-gate-test-token',
  expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
});

/** TEST: three positions the venue reports in the connected trading account, the ones the drawn Home shows; the coin page shows the BTC one. */
const position = (symbol, side, size, leverage, entryPrice, markPrice, unrealisedPnl, margin, liquidationPrice) => ({
  symbol,
  side,
  size,
  entryPrice,
  markPrice,
  unrealisedPnl,
  marginMode: 'cross',
  margin,
  leverageBps: leverage * 10_000,
  liquidationPrice: liquidationPrice ? { known: true, value: liquidationPrice } : { known: false },
  maintenanceMargin: { known: false },
});

/** TEST: how each kind of line counts in the year's tax groups, as svc-bank publishes them on a test stack. */
const taxEffects = {
  deposit: 'neutral',
  welcome_funds: 'income',
  transfer_in: 'neutral',
  transfer_out: 'neutral',
  trade: 'disposal',
  convert: 'disposal',
  fee: 'neutral',
  payment: 'disposal',
  withdrawal: 'neutral',
  space_move: 'neutral',
  order_hold: 'neutral',
  order_release: 'neutral',
  earn: 'income',
  staking: 'neutral',
  reward: 'income',
  other: 'neutral',
};

/** The product agents that open a session, each with the one task it runs. */
const TEST_AGENT_TASKS = {
  navigator: 'navigator.plan',
  support: 'support.draft',
  scanner: 'scanner.rank',
  merchant: 'merchant.watch',
  'copy-intel': 'copy_intel.read',
};
const TEST_OWN_AGENTS = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'TEST BTC grid', template: 'grid-trader' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'TEST ETH buyer', template: 'dca-buyer' },
  { id: '33333333-3333-4333-8333-333333333333', name: 'TEST stop guard', template: 'stop-guard' },
];

export const TRPC = {
  ...supportCalls,
  // identity
  'identity:kyc.status': () => kyc('basic', [kycRecord()]),
  'identity:webauthn.list': () => passkeys(),
  // TEST: the reset's limits, as the Get back in page reads them signed out, and the drawing's 72-hour wait.
  'identity:auth.passwordResetLimits': () => ({ requestMax: 10, windowSeconds: 3600, codeSeconds: 600, secondStepWaitSeconds: 259200 }),
  // TEST: what a link with no token can say, signed out.
  'identity:auth.deadLink': () => ({ sentAt: null, worksSeconds: 1800, newGoesTo: null, verified: false }),
  'identity:rank.get': () => rank(),
  'identity:rank.perks': () => perks(),
  'identity:subAccounts.list': () => [],
  'identity:me': () => ({ userId: owner, handle: 'test_friend' }),
  // Security: the person's own sign-in, devices, recovery and log, and who on the staff looked.
  ...Object.fromEntries(
    [
      'factorStatus',
      'signinMethods',
      'listPasskeys',
      'listSessions',
      'totpManage.status',
      'trustedDevices.list',
      'deviceKey.view',
      'profile.antiPhishing.get',
      'recovery.keys.list',
      'securityLock.read',
      'sessionSettings',
      'securityLog',
      'mfaReset.status',
      'account.compromised.mine',
      'auth.selfFreezeStatus',
    ].map((call) => [`identity:${call}`, securityRoom[call] ?? settled[call]]),
  ),
  'trade:staffAccess.mine': () => ({ rows: [] }),
  'identity:apiKeys.list': () => apiKeys(),
  'identity:developerKeys.list': () => developerKeys(),
  'identity:developerKeys.calls': (input) => developerKeyCalls(input),
  'identity:listOrgs': () => ({ orgs: [] }),
  'identity:developer.apiVersion.get': () => ({ version: null, setAt: null }),
  // /verification: a TEST account at level Basic, approved on 9 Oct, with Full next (drawing: verification.html#approved).
  'identity:kyc.levels.describe': () => ({
    held: 'basic',
    region: 'DE',
    regionResolved: true,
    levels: [
      ['none', { deposit: 'allowed', withdraw: 'allowed', trade: 'allowed', card: 'basic', earn: 'full' }],
      ['basic', { deposit: 'allowed', withdraw: 'allowed', trade: 'allowed', card: 'allowed', earn: 'full' }],
      ['full', { deposit: 'allowed', withdraw: 'allowed', trade: 'allowed', card: 'allowed', earn: 'allowed' }],
      ['institutional', { deposit: 'allowed', withdraw: 'allowed', trade: 'allowed', card: 'allowed', earn: 'allowed' }],
    ].map(([level, states]) => ({
      level,
      current: level === 'basic',
      features: [
        ...Object.entries(states).map(([feature, state]) =>
          state === 'allowed' ? { feature, state, perOffer: false } : { feature, state: 'needs_level', level: state, perOffer: false },
        ),
        { feature: 'rewards', state: 'allowed', perOffer: true },
      ],
      requirements:
        level === 'full'
          ? { published: true, keys: ['proof_of_address', 'source_of_funds'] }
          : level === 'basic'
            ? { published: true, keys: ['legal_name', 'date_of_birth', 'id_document', 'face_photo'] }
            : { published: false },
      reviewHours: level === 'none' ? null : 24,
    })),
  }),
  'pay:withdrawal.tierLimits': () => ({
    enforced: true,
    limits: [
      { tier: 'basic', assetId: 'USDC', perTx: '2000', rolling24h: '10000' },
      { tier: 'full', assetId: 'USDC', perTx: '10000', rolling24h: '50000' },
    ],
  }),
  'identity:kyc.capabilities.get': () => ({
    mapped: true,
    capabilities: [
      ['custody_crypto', 'active', 'basic'],
      ['transfer_crypto', 'active', 'basic'],
      ['trade_crypto', 'active', 'basic'],
      ['custody_fiat', 'unrequested', 'full'],
      ['transfer_fiat', 'unrequested', 'full'],
    ].map(([capability, state, grantedAt]) => ({
      capability,
      state,
      grantedAt,
      reasonCode: null,
      reasonText: null,
      changedAt: '2026-10-09T12:00:00.000Z',
    })),
  }),
  'identity:kyc.history': () => ({
    cases: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        recordId: '33333333-3333-4333-8333-333333333333',
        tier: 'basic',
        jurisdiction: 'US',
        state: 'approved',
        version: 2,
        followsCaseId: null,
        submittedAt: '2026-10-08T12:00:00.000Z',
        decidedAt: '2026-10-09T12:00:00.000Z',
        expiresAt: null,
        reason: null,
        note: null,
        history: [
          { version: 1, state: 'submitted', at: '2026-10-08T12:00:00.000Z' },
          { version: 2, state: 'approved', at: '2026-10-09T12:00:00.000Z' },
        ],
      },
    ],
  }),
  'identity:kyc.tradingChecks.read': () => ({ state: 'cleared', country: 'US', listSet: true }),
  'identity:kyc.profile.read': () => ({ draft: null, unreadableDraft: false, uploadCaps: null, documentCheck: 'connected' }),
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
  // The full list only (/status, /notice): Home's announcement strip asks by kind and stays as it was.
  'notify:notify.notices': (input = {}) => {
    if (input.kind) throw new Error('not answered here');
    return testNotices();
  },
  'identity:apiRateTiers': () => ({
    asOf: new Date(Date.now()).toISOString(),
    tiers: [{ id: 'base', burst: 1200, refillPerMinute: 1200 }],
    grantCeilingPerMinute: null,
  }),
  'identity:developerSandboxes.list': () => ({ sandboxes: [], cap: { limit: 3, held: 0 }, baseUrl: null }),
  'notify:notify.changelog': () => testChangelog(),
  'notify:notify.upcomingChanges': () => ({ upcoming: testChangelog().slice(1, 2), retired: [] }),
  // TEST: the status feed: the API's component as Developers reads it, and the maintenance windows /status lists.
  'notify:notify.statusFeed': () => ({
    ...testStatusFeed(),
    components: [{ component: 'api', state: 'unknown', basis: 'no_measurement', since: null }],
  }),
  // support and the status page: what Help reads
  ...helpCalls(owner),
  ...helpArticleCalls(helpCalls(owner)),
  // Help's "Ask a person" row: a TEST reply time, as the drawing shows it. No support email or phone is set, so neither row shows.
  'support:contactChannels': () => ({
    email: null,
    phone: null,
    chatHours: null,
    replyTime: 'Replies in about 2 hours',
    revision: 1,
    updatedAt: '2026-12-13T00:00:00.000Z',
  }),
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
  'bank:portfolio.valueOverTime': (input) => valueOverTime(input, { now: Date.now(), end: 12481.91, move: 0.0168 }),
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
  // Activity: no notes written yet, nothing on its way, and the TEST groups the server keeps.
  'bank:activity.notes': () => ({ notes: [] }),
  'bank:deposits.pending': () => ({ items: [] }),
  'bank:activity.taxEffects': () => ({ label: 'TEST', effects: taxEffects }),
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
  // protocol: this person has made no wallet yet, so Wallet shows its drawn empty state (demo-world/wallet.mjs has the full one).
  'protocol:embeddedWallet.status': () => ({
    provider: { id: 'test', displayName: 'TEST passkey provider', test: true, capabilities: { export: true, recovery: true } },
    wallet: null,
    gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
  }),
  'trade:ownAgents.results': ({ agentIds = [] } = {}) => ({
    asOf: new Date().toISOString(),
    dayStart: `${today()}T00:00:00.000Z`,
    test: true,
    agents: agentIds.map(testAgentResult),
  }),
  // protocol: the one TEST wallet the account connected; the venue account it owns is its trading account (row d115).
  'protocol:venueWallet.status': () => ({ connections: [venueConnection()] }),
  // The post-quantum account (/uc/safe/post-quantum) on a network that offers it, for a person who has not turned it on:
  // the room's empty state, as protocol.pqAccount.status answers it.
  'protocol:pqAccount.status': () => ({ available: true, account: null }),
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
      assetId: 'USDC',
      engine: 'sandbox',
      metered: true,
    })),
  'agents:own.get': ({ id }) => {
    const agent = TEST_OWN_AGENTS.find((one) => one.id === id);
    if (!agent) throw new Error('no such TEST agent');
    return testOwnAgent(agent);
  },
  'agents:own.list': () => TEST_OWN_AGENTS.map(testOwnAgent),
  'agents:own.sharedWithMe': () => [],
  'agents:own.status': (input = {}) =>
    input.id === TEST_OWN_AGENTS[1].id ? { status: 'paused', pausedAt: ago(2 * 24 * 60) } : { status: 'active' },
  'agents:own.limits.get': () => ({
    limits: { perCall: '5', perSession: '25', perPeriod: '400', period: 'month' },
    agentCap: '500',
    effectivePerSession: '25',
    overageGrace: null,
    assetId: 'USDC',
  }),
  'agents:own.usageLimits.get': () => ({
    alertAt: '300',
    hardLimit: '400',
    email: true,
    month: utcDay(Date.now()).slice(0, 7),
    spent: '212.4',
    alertCrossed: false,
    alert: null,
    hardLimitReached: false,
    hardLimitRoom: '187.6',
    assetId: 'USDC',
  }),
  'agents:own.runs': (input = {}) => (input.id === TEST_OWN_AGENTS[2].id ? [] : testOwnRuns()),
  'agents:own.rules.list': () => [
    { id: '44444444-4444-4444-8444-444444444441', tool: 'trade.quote', choice: 'act_on_request', updatedAt: ago(3 * 24 * 60) },
  ],
  'agents:own.policy.get': () => ({
    rulesRequired: true,
    rules: [
      { id: '44444444-4444-4444-8444-444444444442', effect: 'deny', action: 'amend_order', scope: 'all', createdAt: ago(3 * 24 * 60) },
      { id: '44444444-4444-4444-8444-444444444443', effect: 'allow', action: 'place_order', scope: 'main', createdAt: ago(3 * 24 * 60) },
    ],
    decisions: [],
  }),
  'agents:own.identity.get': () => ({
    token: {
      agentId: TEST_OWN_AGENTS[0].id,
      ownerId: owner,
      scopes: ['trade:read', 'trade:write'],
      issuedAt: ago(8 * 24 * 60),
      expiresAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
      revokedAt: null,
      state: 'active',
    },
  }),
  'agents:own.catalogue': () => ({
    templates: [
      ...['grid-trader', 'dca-buyer', 'rebalancer', 'stop-guard'].map((id) => ({ id, tools: ['trade.quote'] })),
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
  // p2p: six TEST people selling USDC for IDR, and the TEST account's one open order and three finished ones.
  'p2p:offers.page': (input) => p2p.offerPage(input),
  'p2p:offers.get': (input) => p2p.offer(input),
  'p2p:reputation.get': (input) => p2p.reputation(input),
  'p2p:instruments.methods.list': () => p2p.methods(),
  'p2p:trades.contractEscrow': () => p2p.contractEscrow(),
  'p2p:trades.page': (input) => p2p.orderPage(owner, input),
  'p2p:access.eligibility': () => p2p.eligibility(),
  'p2p:fiat.list': () => p2p.fiat(),
  'p2p:trades.quote': (input) => p2p.quote(input),
  'p2p:trades.export': () => p2p.exported(owner),
  'p2p:reputation.myAppeal': () => null,
  'p2p:merchants.me': () => null,
  'p2p:merchants.apiAccess': () => p2p.apiAccess(),
};

export const REST = {
  // TEST: each market's mode as the desk reads it (/status's Trading modes): every one open, so no other room's list changes.
  markets: () => markets.map((m) => ({ ...m, lifecycle: { state: 'OPEN', observedAt: ago(1) } })),
  time: () => ({ serverTime: Date.now() }),
  'history/datasets': () => ({
    datasets: [
      testDataset(1, 'BTC-USDC', 'trades', 412_000_000, '9f2c'.padEnd(60, '0') + '41ab'),
      testDataset(2, 'ETH-USDC', 'book_snapshots', 1_800_000_000, '7d0e'.padEnd(60, '0') + 'c3f1'),
      testDataset(3, 'BTC-USDC', 'candles', 96_000_000, 'a14b'.padEnd(60, '0') + '07e2'),
    ],
    bookIntervalMs: 1000,
    bookSnapshotsStatus: 'configured',
    bookSnapshotsCode: null,
  }),
  tickers: () => tickers(),
  // One market's ticker, as the coin page reads it (/ticker/BTC%2FUSDT): the same TEST prices as the list's.
  ...Object.fromEntries(
    markets.filter(({ quote }) => quote === 'USDT').map(({ symbol }) => [`ticker/${encodeURIComponent(symbol)}`, () => tickers()[symbol]]),
  ),
  'account/balance': () => balances(),
  'ohlcv/*': (symbol) => hourlyCandles(symbol),
  'account/trades': () => fills(),
  'orders/open': () => openOrders(),
  'orders/closed': () => closedOrders(),
  'venue/status': () => ({ enabled: false }),
  'venue/positions': () => ({
    venueId: 'test-venue',
    asOf: new Date(Date.now()).toISOString(),
    value: [
      position('BTC-PERP', 'long', '0.15', 5, '45210', '46923', '256.95', '1407.69', '37200'),
      position('ETH-PERP', 'short', '2', 3, '1482.1', '1449.8', '64.6', '988.07'),
      position('SOL-PERP', 'long', '40', 10, '98.75', '96.42', '-93.2', '395'),
    ],
  }),
  // Fees, read with the venue door off: the TEST venue's published schedule, and our own book off, as at launch.
  'venue/fees': () => testVenueFees(),
  'fees/published': () => ({
    version: 'TEST',
    groups: [
      {
        pairGroup: 'all',
        isDefault: true,
        symbols: ['BTC/USDT'],
        rows: [{ tierId: 'regular', zeroFee: false, makerBps: 8, takerBps: 10, makerRebateBps: null }],
      },
    ],
    tiers: ['regular'],
    feeToken: null,
    ownBook: false,
  }),
  // TEST: two of the person's agents trade a sub-account under an allowance, and their own assistant has one account.
  [`venue/own-agents/${TEST_OWN_AGENTS[0].id}/allowances`]: () => ({ allowances: [testAllowance('a', '12.4', '20')] }),
  [`venue/own-agents/${TEST_OWN_AGENTS[1].id}/allowances`]: () => ({ allowances: [testAllowance('b', '10', '10')] }),
  [`venue/own-agents/${TEST_OWN_AGENTS[2].id}/allowances`]: () => ({ allowances: [] }),
  [`venue/own-agents/${TEST_OWN_AGENTS[0].id}/orders`]: () => ({ orders: testOwnOrders() }),
  [`venue/own-agents/${TEST_OWN_AGENTS[0].id}/pnl`]: () => testOwnPnl(),
  [`venue/own-agents/${TEST_OWN_AGENTS[2].id}/orders`]: () => ({ orders: [] }),
  'venue/agent-accounts': () => ({ accounts: [testAgentAccount()] }),
  [`venue/agent-accounts/connections/${developerKeys().keys.find((one) => one.kind === 'agent').id}/activity`]: () => ({
    keyId: developerKeys().keys.find((one) => one.kind === 'agent').id,
    accountId: 'test-agent-account-1',
    asOf: new Date().toISOString(),
    rows: Array.from({ length: 62 }, (_, i) => ({
      at: ago(i * 10),
      tool: 'trade.quote',
      outcome: 'accepted',
      status: 200,
      code: null,
      order: null,
      requestId: `test-request-${i}`,
    })),
  }),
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
  // TEST: the open long's opening fill, so the coin page's activity is drawn.
  'venue/fills': () => ({
    venueId: 'test-venue',
    asOf: new Date(Date.now()).toISOString(),
    value: [
      {
        fillId: 'test-fill-1',
        venueClientOrderId: null,
        symbol: 'BTC-PERP',
        side: 'buy',
        price: '45210',
        amount: '0.15',
        role: 'taker',
        venueFee: '2.71',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: ago(5 * 60),
      },
    ],
  }),
  // TEST: what the venue reports in that trading account, so Home's Get started has its money step done.
  'venue/balances': () => ({
    venueId: 'test-venue',
    asOf: new Date(Date.now()).toISOString(),
    value: [{ asset: 'USDC', free: '25', locked: '0', total: '25' }],
  }),
};

/** The GET reads that are neither tRPC nor /api/v1, by their whole path: the developer portal's, the edge's and svc-ws's. */
export const PLAIN = {
  '/api/trade/developer-portal/hosts': () => ({
    hosts: [
      { protocol: 'rest', environment: 'production', host: 'api.local-test.test' },
      { protocol: 'rest', environment: 'sandbox', host: 'api.sandbox.local-test.test' },
      { protocol: 'rest', environment: 'regional', host: null },
      { protocol: 'websocket', environment: 'production', host: 'ws.local-test.test' },
      { protocol: 'websocket', environment: 'sandbox', host: 'ws.sandbox.local-test.test' },
      { protocol: 'websocket', environment: 'regional', host: null },
      { protocol: 'fix', environment: 'production', host: null },
      { protocol: 'fix', environment: 'sandbox', host: null },
      { protocol: 'fix', environment: 'regional', host: null },
    ],
  }),
  '/api/edge/rate-limits/keys/55555555-5555-4555-8555-555555555555/usage': () => ({
    state: 'counted',
    asOf: new Date(Date.now()).toISOString(),
    keyId: '55555555-5555-4555-8555-555555555555',
    since: ago(180),
    used: 4120,
    refused: 0,
    remaining: 888,
    burst: 1200,
    refillPerMinute: 1200,
  }),
  '/api/edge/rate-limits/usage': () => ({
    state: 'counted',
    asOf: new Date(Date.now()).toISOString(),
    day: utcDay(Date.now()),
    callsToday: 38,
    remaining: 1146,
    burst: 1200,
    refillPerMinute: 1200,
  }),
  '/ws/streams': () => ({ timing: { heartbeatMs: 20_000, muxIdleMs: 60_000 } }),
};

/** The reads above that their service refuses: no bot policy is published. */
export const PLAIN_REFUSED = {
  '/api/trade/developer-portal/bot-policy': {
    status: 503,
    json: { error: 'no bot policy is published', code: 'trade.developer_bot_policy_unset' },
  },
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

/** Four TEST changelog entries, newest first: one breaking with its date, one breaking without. */
function testChangelog() {
  const entry = (n, title, area, publishedAt, breaking = false, releaseOn = null) => ({
    id: `cccccccc-cccc-4ccc-8ccc-ccccccccccc${n}`,
    kind: 'changelog',
    title: `TEST: ${title}`,
    body: 'TEST',
    status: 'published',
    publishedAt,
    startsAt: null,
    endsAt: null,
    version: 1,
    asset: null,
    network: null,
    phase: null,
    changelog: {
      area,
      breaking,
      endpoints: [],
      scopes: [],
      addedOn: null,
      releaseOn,
      before: null,
      after: null,
      migrationNote: null,
      retired: [],
    },
    category: null,
    audience: 'everyone',
    language: 'en',
  });
  return [
    entry(4, 'cancel by client id returns the first outcome on a repeat', 'trading', '2026-10-19T08:00:00.000Z'),
    entry(3, 'balances event renamed to balance.changed', 'websocket', '2026-10-14T08:00:00.000Z', true, '2026-11-18'),
    entry(2, 'new read: your tier and the volume counted', 'account', '2026-10-08T08:00:00.000Z'),
    entry(1, 'sub-account list gains a cursor', 'account', null, true),
  ];
}

function testDataset(n, symbol, kind, byteLength, sha256) {
  const day = '2026-10-20';
  return {
    id: `test-dataset-${n}`,
    key: `${kind}/${symbol}/${day}`,
    symbol,
    kind,
    day,
    windowStart: `${day}T00:00:00.000Z`,
    windowEnd: '2026-10-21T00:00:00.000Z',
    schemaVersion: '1',
    format: 'ndjson',
    compression: 'gzip',
    rowCount: 1000,
    byteLength,
    sha256,
    firstSequence: null,
    lastSequence: null,
    completenessPct: '100',
    gaps: [],
    provenance: 'TEST',
    generatedAt: '2026-10-21T00:10:00.000Z',
    supersededBy: null,
    corrections: [],
    downloadPath: `test-dataset-${n}/download`,
  };
}

const today = () => utcDay(Date.now());
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

function testOwnAgent({ id, name, template }) {
  return {
    id,
    template,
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

/** TEST: what each of the person's three agents did: a grid that trades, a buyer that is paused, a guard that sets stops. */
function testAgentResult(agentId) {
  const n = Math.max(
    0,
    TEST_OWN_AGENTS.findIndex((agent) => agent.id === agentId),
  );
  const event = (id, minutes, kind, rest) => ({
    id,
    at: ago(minutes),
    kind,
    side: null,
    symbol: null,
    size: null,
    price: null,
    state: null,
    made: null,
    code: null,
    asked: null,
    left: null,
    ...rest,
  });
  const btc = { symbol: 'BTC-USDC', size: '0.002', state: 'filled' };
  const rules = [
    { kind: 'grid', base: 'BTC', lower: '44000', upper: '48000', grids: 8, perGrid: '2.5' },
    { kind: 'dca', base: 'ETH', amount: '10', every: 'daily' },
    { kind: 'stop', owner: `0x${'a1'.repeat(20)}`, distancePct: '4' },
  ][n];
  return {
    agentId,
    asset: n === 2 ? null : 'USDC',
    today: [
      { made: '18.2', orders: 14, refused: 1 },
      { made: '0', orders: 0, refused: 0 },
      { made: '0', orders: 3, refused: 0 },
    ][n],
    week: [
      { made: '126.4', orders: 96, refused: 1 },
      { made: '-4.8', orders: 5, refused: 0 },
      { made: '0', orders: 8, refused: 0 },
    ][n],
    markets: [['BTC-USDC'], ['ETH-USDC'], []][n],
    plan: {
      agentId,
      planId: `cccccccc-cccc-4ccc-8ccc-ccccccccccc${n}`,
      rules,
      status: 'running',
      lastCode: null,
      nextAt: null,
      startedAt: ago(9 * 24 * 60),
      stoppedAt: null,
    },
    recent: [
      [
        event('o1', 4, 'order', { ...btc, side: 'buy', price: '46880' }),
        event('o2', 23, 'order', { ...btc, side: 'sell', price: '46940', made: '0.12' }),
        event('r1', 37, 'refused', {
          side: 'buy',
          symbol: 'BTC-USDC',
          size: '0.0003',
          code: 'agents.allowance_exceeded',
          asked: '14',
          left: '12.4',
        }),
      ],
      [],
      [event('s1', 320, 'stop_set', { side: 'sell', symbol: 'SOL-PERP', size: '2', price: '92.4' })],
    ][n],
  };
}

const TEST_ORDERS = [
  [31, 'buy', '46880', 'filled'],
  [52, 'sell', '46940', 'filled'],
  [80, 'buy', '46860', 'filled'],
  [104, 'sell', '47020', 'open'],
  [126, 'buy', '46700', 'open'],
  [143, 'sell', '46990', 'canceled'],
];

function testOwnOrders() {
  return TEST_ORDERS.map(([minutes, side, price, status], i) => ({
    orderId: `55555555-5555-4555-8555-55555555555${i}`,
    symbol: 'BTC-USDC',
    side,
    size: '0.002',
    price,
    signedBy: `0x${'a1'.repeat(20)}`,
    subAccount: `0x${'51ba'.repeat(10)}`,
    state: 'accepted',
    order: {
      venueOrderId: `test-venue-order-${i}`,
      venueClientOrderId: `test-client-${i}`,
      symbol: 'BTC-USDC',
      side,
      type: 'limit',
      timeInForce: 'GTC',
      price,
      amount: '0.002',
      filled: status === 'filled' ? '0.002' : '0',
      remaining: status === 'open' ? '0.002' : '0',
      averagePrice: status === 'filled' ? price : null,
      status,
      locked: '0',
      lockedAsset: 'USDC',
      reduceOnly: false,
    },
    placedAt: ago(minutes),
  }));
}

function testOwnRuns() {
  const run = (sequence, minutes, status, cost, task) => ({
    sessionId: '66666666-6666-4666-8666-666666666666',
    task,
    refusalCode: status === 'refused' ? 'agents.spend.cap_exceeded' : null,
    cost,
    assetId: 'USDC',
    occurredAt: ago(minutes),
    messageParams: {},
    sequence,
    status,
    tool: null,
    requestId: null,
  });
  return [
    run(148, 30, 'executed', '0.06', 'trade.quote'),
    run(147, 122, 'executed', '0.08', 'trade.quote'),
    run(146, 154, 'refused', '0', 'trade.quote'),
    run(145, 14 * 60, 'executed', '0.04', 'trade.quote'),
    run(144, 18 * 60, 'executed', '0.1', 'trade.quote'),
  ];
}

function testOwnPnl() {
  const shape = [3, -2, 4, 1, 0, -2, 5, 6, 5, -3, -1, 6, 2, 1, 3, 0, -3, -2, -2, 0, 1, 6, -3, 1, 2, -1, 4, -3, 5, 2];
  const days = shape.map((v, i) => ({
    day: utcDay(Date.now() - (29 - i) * DAY),
    realised: (v * 1.3).toFixed(2),
  }));
  const sum = (from) =>
    days
      .slice(from)
      .reduce((a, d) => a + Number(d.realised), 0)
      .toFixed(2);
  return {
    asset: 'USDC',
    days,
    today: days.at(-1).realised,
    week: sum(23),
    total: sum(0),
    fills: 41,
    best: { symbol: 'BTC-USDC', side: 'sell', amount: '0.002', price: '47310', realised: '1.24', filledAt: ago(6 * 24 * 60) },
    worst: { symbol: 'BTC-USDC', side: 'buy', amount: '0.002', price: '47880', realised: '-0.96', filledAt: ago(10 * 24 * 60) },
    asOf: ago(1),
    test: true,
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

const bps = (value) => ({ known: true, value });
const tierRates = (name, fromVolume, [spotMaker, spotTaker, perpMaker, perpTaker]) => ({
  name,
  fromVolume,
  spot: { makerFeeBps: bps(spotMaker), takerFeeBps: bps(spotTaker) },
  perpetual: { makerFeeBps: bps(perpMaker), takerFeeBps: bps(perpTaker) },
});
const testMarket = (symbol, kind, cap) => ({
  symbol,
  kind,
  makerFeeBps: { known: false },
  takerFeeBps: { known: false },
  builderFeeCapBps: bps(cap),
  builderFeeBps: bps('0.5'),
});

/** The TEST venue's public fee schedule: four tiers and three markets, each rate set by tier as the TEST venue sets it. */
function testVenueFees() {
  return {
    venueId: 'test-venue',
    value: {
      venue: { id: 'test-venue', displayName: 'TEST venue' },
      schedule: {
        tiers: [
          tierRates('Tier 0', '0', ['4', '7', '1.5', '4.5']),
          tierRates('Tier 1', '5000000', ['3', '6', '1.2', '4']),
          tierRates('Tier 2', '25000000', ['2', '5', '0.8', '3.5']),
          tierRates('Tier 3', '100000000', ['1', '4', '0.4', '3']),
        ],
        volumeAsset: 'USDC',
        volumeDays: 14,
      },
      markets: [
        testMarket('BTC-PERP', 'perpetual', '10'),
        testMarket('ETH-PERP', 'perpetual', '10'),
        testMarket('PURR-USDC', 'spot', '100'),
      ],
      test: true,
      label: 'TEST',
    },
    asOf: new Date(Date.now()).toISOString(),
  };
}
