import { endsPlainly, logged, logLine } from '@intafaced/feature-kit';
import { bigDatesReader } from './market-facts/big-dates.js';
import { coinFactsReader } from './market-facts/coin-facts.js';
import { dayRatesReader } from './market-facts/day-rates.js';
import Fastify, { LogController } from 'fastify';
import { databaseRetrySeconds, sslFor } from '@intafaced/db';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { createIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { createIdentityOperationDecisionClient } from '@intafaced/contracts/operation-identity-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { createStepUpCheck } from '@intafaced/contracts/step-up-check';
import { TradingControls } from './controls/trading-controls.js';
import { createLiveTradingOperator } from './controls/identity-port.js';
import { JetStreamEventBus, type Subscription } from '@intafaced/events';
import { createConnectionControl, createReviewRead } from './quant/live-run/assistant-review.js';
import { assertNoLocalTestFixtures, betaShortcuts, edgeTrustFromEnv, isExplicitDevOrTest } from '@intafaced/config';
import { env } from './env.js';
import { TradeService } from './spot/trade-service.js';
import { readOcoIntents } from './spot/oco-intent.js';
import { readOrderLinks } from './spot/order-links.js';
import { readOrderHolds } from './spot/order-holds.js';
import { createMarketMaintenanceReader } from './market-maintenance-read.js';
import { createRankPerksClient } from './spot/rank-perks.js';
import { createLedgerClient } from './ledger-client.js';
import { createLedgerPages } from './ledger-history.js';
import { VenueMarginSamples } from './venue/venue-margin-samples.js';
import { registerClosureCheck } from './closure/closure-check.js';
import { caughtUp, subscribeSelfFreeze, subscribeStaffAccountFreeze, subscribeSupportAccountFreeze } from './self-freeze-events.js';
import { createTradeRouter, type TradeRouter } from './router.js';
import { OwnAgentPlans } from './venue/own-agent-plans.js';
import { OwnRuleWatch } from './venue/own-rule-watch.js';
import type { OwnAgentsDoor } from './venue/own-agents-router.js';
import { identityApprovalBook } from './admin/identity-approval.js';
import { createLiveTierClient } from './live-tier.js';
import { PlatformPauseDesk, sameSymbol } from './controls/platform-pauses.js';
import { bindTradingRestrictApprovals, currentTradingRestrictApprovals } from './admin/trading-restrict.js';
import { wireTradeOpsAdmin } from './admin/wire.js';
import { chartOwnerValuesPublicReader } from './admin/chart-owner-values.js';
import { chartFeedCandleGate, parseExportRowLimit, parseFallbackSources } from './admin/chart-feed-controls.js';
import { registerPublicRest } from './public-rest.js';
import { presentAccountFees, registerPrivateRest } from './private-rest.js';
import { registerSupportBalanceRead } from './support/balance-read.js';
import {
  registerSupportLinkedRecords,
  registerSupportVenueLinks,
  registerSupportVenueWithdrawals,
  venueBalances,
} from './support/venue-reads.js';
import { sqlStopTrigger } from './spot/stop-trigger-door.js';
import { registerQuantLiveDeployRest } from './quant/live-deploy-rest.js';
import { registerFeeTierRest } from './spot/fee-tier-rest.js';
import { endExpiredPasses } from './spot/tier-passes.js';
import { registerVipRest } from './spot/vip-rest.js';
import { createRequestEdgeContext } from './edge-trust.js';
import { installRouteInventory } from './route-inventory.js';
import { installOwnWalletGuard } from './venue/own-wallets.js';
import { RISK_KINDS, SqlPreparedActionStore } from './venue/prepared-action-store.js';
import { SharedTrades, SqlSharedTradeStore } from './venue/shared-trades.js';
import { SqlKeptMonthsStore } from './statements/kept-months.js';
import { FreezeLeft, SqlFreezeLeftStore } from './venue/freeze-left.js';
import { SqlTradeChecksStore } from './venue/trade-checks.js';
import { SqlTradeNotesStore } from './venue/trade-notes.js';
import { SqlTradeJournalStore } from './venue/trade-journal-store.js';
import { parseBuilderFee } from './venue/user-venue-door.js';
import { OrderSender, SENDER_LINE } from './venue/who-sends.js';
import { wireUserVenue } from './venue/wire.js';
import { wireVenueAgents } from './venue/agents-wire.js';
import { SqlAgentConnectionStore } from './venue/agent-connection-store.js';
import { installAgentKeyConfinement, isConfinedAgentKey } from './venue/agent-key-confinement.js';
import { LiveRuns, parseLiveRunValues } from './quant/live-run/live-runs.js';
import { SignalRuns } from './quant/live-run/signal-runs.js';
import { EverythingOff } from './quant/live-run/everything-off.js';
import { labTests } from './quant/live-run/lab-tests.js';
import { labWants } from './quant/live-run/lab-wants.js';
import { followStands } from './quant/live-run/trader-stands.js';
import { followEnded } from './quant/live-run/trader-ended.js';
import { traderWants } from './quant/live-run/trader-wants.js';
import { registerAlertDoor } from './quant/live-run/alerts.js';
import { otherSenders } from './quant/live-run/other-senders.js';
import { asksStill } from './quant/live-run/still-acts.js';
import { observePositions } from './quant/live-run/assistant-positions.js';
import { busRunEnded, keepTelling, tellEnded } from './quant/live-run/run-ended-notice.js';
import { busPermissionEnds, tellPermissionEnds } from './quant/live-run/run-permission-notice.js';
import { StrategyDoor } from './quant/live-run/strategy-door.js';
import { strategyOrderBound } from './quant/live-run/signal-start.js';
import { SignalStore } from './quant/live-run/signal-store.js';
import { StrategyHaltDesk } from './quant/live-run/halts.js';
import { createIdentityFreezeRead } from './quant/live-run/ports.js';
import { assertCannotRaise, assertIdeasHaveLogin } from './quant/live-run/ideas-login.js';
import { SqlLiveRunStore } from './quant/live-run/sql-store.js';
import { VenueProtections } from './venue/protections.js';
import { SqlEngineProtectionStore } from './venue/protection-store.js';
import { SqlEntryExitStore } from './venue/entry-exit-store.js';
import { busEntryExitNotices, VenueEntryExits } from './venue/entry-exits.js';
import { ServerAgentKeys, SqlServerAgentKeyStore } from './venue/server-agent-keys.js';
import { AutoTopUpEnded, busAutoTopUpEnded, endAutoTopUps } from './venue/auto-top-up-ended.js';
import { AccountPace, accountPaceSetting } from './venue/account-pace.js';
import { installRequestLane } from './venue/venue-lane.js';
import { BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE, VenueBalanceWatch } from './venue/balance-watch.js';
import { spreadPieces } from './venue/spread-fills.js';
import { WalletArrivalWatch, walletWatchFromEnv } from './venue/wallet-arrival-watch.js';
import { ActiveUsers, VENUE_DESK_ACTIVE_MS } from './venue/active-users.js';
import { SqlBalanceWatchStore } from './venue/balance-watch-store.js';
import { ReachedByAccount } from './venue/reached-by-account.js';
import { busRiskAlertNotices, VenueRiskAlerts } from './venue/risk-alerts.js';
import { MarginUseLevelsUnsetError, MarginUseWatch, marginUseLevels } from './venue/margin-use-watch.js';
import { SqlMarginUseStore } from './venue/margin-use-store.js';
import { registerNewOrdersStop, SqlNewOrdersStop } from './venue/new-orders-stop.js';
import { busUncoveredNotices } from './venue/uncovered-notice.js';
import { UrgentNoticeWatch } from './venue/urgent-notice-watch.js';
import { coinOfSymbol } from './venue/urgent-notice-math.js';
import { SqlUrgentNoticeStore } from './venue/urgent-notice-store.js';
import { SqlWalkAwayStore } from './venue/walk-away-store.js';
import { WalkAways } from './venue/walk-away.js';
import { SqlRiskAlertStore } from './venue/risk-alerts-store.js';
import { busProfitLockNotices, VenueProfitLocks } from './venue/profit-lock.js';
import { ageProfitLock, SqlProfitLockStore } from './venue/profit-lock-store.js';
import { VenueDailyLossLimits } from './venue/daily-loss-limit.js';
import { VenueCoolDowns } from './venue/cool-down.js';
import { ageCoolDown } from './venue/cool-down-store.js';
import { VenueTradeLimits } from './venue/trade-limit.js';
import { ageTradeLimit } from './venue/trade-limit-store.js';
import { ageDailyLossLimit } from './venue/daily-loss-limit-store.js';
import { VenueSpotConditionals } from './venue/spot-conditionals.js';
import { SqlSpotConditionalStore } from './venue/spot-conditional-store.js';
import { VenueAlgoOrders } from './venue/venue-algo.js';
import { SqlVenueAlgoStore } from './venue/venue-algo-store.js';
import { wireBuilderFees } from './builder-fee/wire.js';
import { isTestVenue } from '@intafaced/venue-contracts';
import { VipApplicationStore, parseVipProofKey } from './spot/vip-applications.js';
import { assertMakerRebatesPayable, parseFeeScheduleJson } from './spot/fee-schedule.js';
import { feeScheduleAt } from './spot/fee-schedule-store.js';
import { feeTierAt } from './spot/fee-tier-store.js';
import { currentRiskForMarkets } from './admin/risk.js';
import { presentPairRisk } from './spot/pair-rules.js';
import { writeOperatorAudit } from './admin/common.js';
import { FEED_WATCH_INTERVAL_MS, runFeedWatchTick } from './admin/feed-health.js';
import { startFeeTierJobs } from './spot/fee-tier-jobs.js';
import { closeWhenAnswered, loggedRequest, openWrites, registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { stillWorking } from './venue/still-working.js';
import { createJobHost } from './futures/job-host.js';
import { SqlMarketLifecycleAuthority, SqlMarketLifecycleEvidenceStore, assertNoLocalTestLifecycleRows } from './market-lifecycle.js';
import { registerMarketLifecycleRoutes } from './market-lifecycle-routes.js';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { registerTestAgeDoor } from './test-age-door.js';
import { logTrpcServerFault } from './trpc-error-log.js';
import { installTradeErrorHandler } from './error-handler.js';

endsPlainly();
registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

assertNoLocalTestFixtures(process.env);
const testAgeDoor = testAgeDoorOpen(process.env);

const line = {
  infer: true,
  backoff: databaseRetrySeconds,
  ...sslFor(env.DATABASE_URL, env.DATABASE_SSL),
  connection: { search_path: 'trade,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
} as const;
const sql = postgres(env.DATABASE_URL, { ...line, max: env.DATABASE_POOL_MAX });
await sql`SELECT 1 FROM trade.markets LIMIT 1`.catch((cause) => {
  throw new Error('trade schema is missing — run migrations before starting svc-trade', { cause });
});
await assertNoLocalTestLifecycleRows(sql, process.env);

const s2s = s2sFromEnv(env, 'svc-trade');
const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;
const outS2s = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const ledger = createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const ledgerPages = createLedgerPages(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
bindTradingRestrictApprovals(identityApprovalBook(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s));
const tradingControls = new TradingControls(
  sql,
  createLiveTradingOperator({ url: env.IDENTITY_URL, serviceSecret: env.INTERNAL_SERVICE_SECRET, s2s: outS2s }),
  createIdentityOperationDecisionClient({
    owner: 'svc-trade',
    identityUrl: env.IDENTITY_URL,
    secret:
      env.IDENTITY_ADMISSION_SECRET !== env.INTERNAL_SERVICE_SECRET && env.IDENTITY_ADMISSION_SECRET !== env.EDGE_PRINCIPAL_SECRET
        ? env.IDENTITY_ADMISSION_SECRET
        : undefined,
    s2s: outS2s,
  }),
);
const perks = createRankPerksClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const marketLifecycleStore = new SqlMarketLifecycleEvidenceStore(sql);
const marketLifecycle = new SqlMarketLifecycleAuthority(sql, {
  futuresEnabled: env.TRADE_FUTURES_ENABLED,
});
const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: ['trade'],
});
const feeSchedule = parseFeeScheduleJson(env.TRADE_FEE_SCHEDULE);
assertMakerRebatesPayable(feeSchedule);
const app = Fastify({
  logger: { level: env.LOG_LEVEL, serializers: { req: loggedRequest, err: logged.err } },
  logController: new LogController({ disableRequestLogging: true }),
  maxParamLength: 5_000,
});
/** An update waits for every order that is under way, and not for what is only read: the services that stay up may read here for seconds. */
const READS_MS = 1_500;
const writes = openWrites();
app.addHook('onRequest', async (req, reply) => writes.heard(req.method, reply.raw));
installRequestLane(app);
installTradeErrorHandler(app);
installRouteInventory(app, { edgeSecret: env.EDGE_PRINCIPAL_SECRET, edgeTrust: edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });
const agentConnectionStore = new SqlAgentConnectionStore(sql);
installAgentKeyConfinement(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  confined: (principal) => isConfinedAgentKey(agentConnectionStore, principal),
});
retainRawBody(app);
const trade = new TradeService(sql, {
  accountAdmission: tradingControls,
  marketLifecycle,
  futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
  futuresEnabled: env.TRADE_FUTURES_ENABLED,
  bus,
  feeSchedule,
});
const stepUp = createStepUpCheck({
  service: 'svc-trade',
  skip: betaShortcuts().skipConfirm,
  approvals: env.IDENTITY_URL?.trim()
    ? createIdentityApprovalClient({
        service: 'svc-trade',
        baseUrl: env.IDENTITY_URL,
        internalSecret: env.INTERNAL_SERVICE_SECRET,
        fail: (message, code) => Object.assign(new Error(message), { code }),
        s2s: outS2s,
      })
    : null,
});
// There is no goodbye when this process ends: its last order may still be on its way then (who-sends.ts).
const sender = new OrderSender(sql, postgres(env.DATABASE_URL, { ...line, ...SENDER_LINE }));
await sender.start();
const walkAwayStore = new SqlWalkAwayStore(sql);
const userVenueWiring = wireUserVenue({
  app,
  sql,
  sender,
  bus,
  stepUp,
  perks,
  outS2s,
  doorS2s,
  stopSpreads: async (exit) => venueAlgoRef?.stopSpreads(exit),
  cameBack: (who, at) => walkAwayStore.over(who, at),
});
const newOrdersStop = new SqlNewOrdersStop(sql);
registerNewOrdersStop(app, { stop: newOrdersStop, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
registerClosureCheck(app, { sql, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, venueLeft: userVenueWiring.venueLeft });
const {
  userVenueDoors,
  userVenue,
  userVenueRouter,
  userVenueStore,
  venueListings,
  venueDelistingNotices,
  venueConverts,
  dailyLossStore,
  personDays,
  coolDownStore,
  tradeLimitStore,
} = userVenueWiring;
registerSupportBalanceRead(app, {
  balances: async (userId) => {
    if (!userVenue) throw new Error('the user-venue door is off');
    return venueBalances({ venue: () => userVenue.venue(), store: userVenueStore }, userId);
  },
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
});
registerSupportVenueWithdrawals(app, { store: userVenue ? userVenueStore : null, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
const supportLinkDeps = {
  source: userVenue
    ? {
        venue: () => userVenue.venue(),
        store: userVenueStore,
        orderState: (userId: string, actionKey: string) => userVenue.ownOrderState(userId, actionKey),
      }
    : null,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
};
registerSupportVenueLinks(app, supportLinkDeps);
registerSupportLinkedRecords(app, supportLinkDeps);
const {
  agentAccountValues,
  agentAccounts,
  agentOrders,
  agentActivity,
  agentDesk,
  ownAgentTrading,
  ownAgentRebalance,
  ownAgentPlanStore,
  ownAgentAllowances,
} = wireVenueAgents({
  sql,
  userVenue,
  stepUp,
  outS2s,
  agentConnectionStore,
});
const serverAgentKeys = new SqlServerAgentKeyStore(sql);
const protectionTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const protectionFreeze = createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const protectionEngineMs = env.TRADE_PROTECTION_ENGINE_INTERVAL_MS;
if (userVenue && protectionEngineMs === 0)
  process.stderr.write(
    logLine({
      level: 'error',
      msg: 'trade.protection_engine.off',
      message: 'TRADE_PROTECTION_ENGINE_INTERVAL_MS is 0: no stop follows a fill, and nobody hears of one',
    }),
  );
const venueEntryExits = userVenue
  ? new VenueEntryExits({
      door: userVenue,
      store: new SqlEntryExitStore(sql),
      watchPractice: protectionEngineMs > 0,
      keys: new ServerAgentKeys({ store: serverAgentKeys, keySeed: env.TRADE_AGENT_KEY_SEED, now: () => new Date() }),
      notices: busEntryExitNotices(bus),
      closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
      liveTier: (userId) => protectionTier.tierOf(userId),
      freeze: protectionFreeze,
      now: () => new Date(),
    })
  : null;
const venueProtections: VenueProtections | null =
  userVenue && venueEntryExits
    ? new VenueProtections({
        door: userVenue,
        entryExits: venueEntryExits,
        store: new SqlEngineProtectionStore(sql),
        keys: serverAgentKeys,
        sharedWith: () => [venueSpotConditionals],
        waitingExits: (userId, owner) => venueEntryExits.waitingFor(userId, owner),
        keySeed: env.TRADE_AGENT_KEY_SEED,
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        liveTier: (userId) => protectionTier.tierOf(userId),
        freeze: protectionFreeze,
        notices: busUncoveredNotices(bus),
        now: () => new Date(),
      })
    : null;
let venueAlgoRef: VenueAlgoOrders | null = null;
const venueSpotConditionals: VenueSpotConditionals | null = userVenue
  ? new VenueSpotConditionals({
      door: userVenue,
      store: new SqlSpotConditionalStore(sql),
      keys: serverAgentKeys,
      sharedWith: () => [venueProtections],
      waitingExits: (userId, owner) => venueEntryExits?.waitingFor(userId, owner) ?? Promise.resolve(0),
      activeAlgoCount: (userId, owner) => venueAlgoRef?.activeCountForOwner(userId, owner) ?? Promise.resolve(0),
      cancelAlgosForOwner: (userId, owner, reason) => venueAlgoRef?.cancelForOwner(userId, owner, reason) ?? Promise.resolve(),
      keySeed: env.TRADE_AGENT_KEY_SEED,
      liveTier: (userId) => protectionTier.tierOf(userId),
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      notices: busUncoveredNotices(bus),
      now: () => new Date(),
    })
  : null;
const platformPauses = new PlatformPauseDesk({
  sql,
  approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
  now: () => new Date(),
  // Bots run on the venue's markets, most of which are not in our own list.
  marketIdBySymbol: async (symbol) => {
    const own = await trade.marketBySymbol(symbol);
    if (own || !userVenue) return own?.id ?? null;
    const { value } = await (await userVenue.venue()).markets(null);
    return value.find((market) => sameSymbol(market.symbol, symbol))?.symbol ?? null;
  },
});
const venueAlgo =
  userVenue && venueSpotConditionals
    ? new VenueAlgoOrders({
        door: userVenue,
        store: new SqlVenueAlgoStore(sql),
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        agent: venueSpotConditionals,
        pauses: platformPauses,
        now: () => new Date(),
      })
    : null;
venueAlgoRef = venueAlgo;
if (userVenue) endAutoTopUps(new AutoTopUpEnded({ sql, door: userVenue, tell: busAutoTopUpEnded(bus), now: () => new Date() }));
const venueDeskUsers = new ActiveUsers(VENUE_DESK_ACTIVE_MS);
const balanceWatchStore = new SqlBalanceWatchStore(sql);
const venueBalanceWatch = userVenue
  ? new VenueBalanceWatch({
      venue: () => userVenue.venue(),
      accounts: (venueId) => userVenueStore.ownerSignedAccountsAll(venueId),
      onDesk: {
        users: () => venueDeskUsers.active(),
        accountsOf: (venueId, userId) => userVenueStore.ownerSignedAccounts(userId, venueId),
      },
      store: balanceWatchStore,
      pace: new AccountPace(
        accountPaceSetting(env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, 'TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE') ??
          BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE,
        () => new Date(),
      ),
      publish: async (userId, change) => {
        await bus.publish('venueBalanceChanged', { ...change, userId }, { idempotencyKey: `${change.changeId}:${userId}` });
      },
      pieces: (account, since) => spreadPieces(sql, account, since),
      publishFill: async (userId, fill) => {
        marginUseWatch.filled(fill);
        urgentNoticeWatch.filled(fill);
        await bus.publish('venueOrderFilled', { ...fill, userId }, { idempotencyKey: `${fill.fillKey}:${userId}` });
      },
      now: () => new Date(),
    })
  : null;
const marginUseLevelsSet = (() => {
  try {
    return marginUseLevels(env.TRADE_MARGIN_USE_WARN_LEVELS);
  } catch (err) {
    if (!(err instanceof MarginUseLevelsUnsetError)) throw err;
    process.stderr.write(logLine({ level: 'warn', msg: err.code, message: err.message }));
    return null;
  }
})();
const venueMarginSamples = new VenueMarginSamples(sql, (err) => app.log.warn({ err }, 'venue margin sample not kept'));
const marginUseWatch = new MarginUseWatch({
  venue: userVenue ? () => userVenue.venue() : null,
  accounts: (venueId) => userVenueStore.ownerSignedAccountsAll(venueId),
  orderedSince: (venueId, since) => userVenueStore.orderedSince(venueId, since),
  store: new SqlMarginUseStore(sql),
  keepForMarginHistory: (account, read) => venueMarginSamples.keep(account, read),
  publish: async (w) => {
    await bus.publish('venueMarginUseWarned', w, { idempotencyKey: w.alertKey });
  },
  levels: marginUseLevelsSet,
  now: () => new Date(),
  // A look for a position weighs what the balance watch's glance at an account does, and most accounts are due only once an hour.
  restPerMinute:
    2 *
    (accountPaceSetting(env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, 'TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE') ??
      BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE),
});
const urgentNoticeWatch = new UrgentNoticeWatch({
  venue: userVenue ? () => userVenue.venue() : null,
  accounts: (venueId) => userVenueStore.ownerSignedAccountsAll(venueId),
  orderedSince: (venueId, since) => userVenueStore.orderedSince(venueId, since, RISK_KINDS),
  store: new SqlUrgentNoticeStore(sql),
  publish: async (notice) => {
    await bus.publish('venueUrgentNotice', notice, { idempotencyKey: notice.alertKey });
  },
  loanNear: async (notice) => {
    await bus.publish('venueLoanNear', notice, { idempotencyKey: notice.noticeKey });
  },
  loanSold: async (notice) => {
    await bus.publish('venueLoanSold', { ...notice, sold: [...notice.sold] }, { idempotencyKey: notice.noticeKey });
  },
  moved: (account, at) => balanceWatchStore.moved(account, at),
  unwatched: async (notice) => {
    await bus.publish('venueUnwatched', notice, { idempotencyKey: notice.noticeKey });
  },
  away: {
    store: walkAwayStore,
    broken: async ({ symbols, ...notice }) => {
      const coins = symbols.map(coinOfSymbol);
      await bus.publish('venueWalkAwayBroken', { ...notice, coins }, { idempotencyKey: notice.noticeKey });
    },
  },
  now: () => new Date(),
  restPerMinute:
    2 *
    (accountPaceSetting(env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, 'TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE') ??
      BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE),
});
const venueDailyLoss = userVenue
  ? new VenueDailyLossLimits({ door: userVenue, store: dailyLossStore, now: () => new Date(), days: personDays })
  : null;
const walkAways = userVenue
  ? new WalkAways({ door: userVenue, store: walkAwayStore, signed: userVenueStore, now: () => new Date() })
  : null;
const venueCoolDowns = userVenue ? new VenueCoolDowns({ door: userVenue, store: coolDownStore, now: () => new Date() }) : null;
const venueTradeLimits = userVenue ? new VenueTradeLimits({ door: userVenue, store: tradeLimitStore, now: () => new Date() }) : null;
const venueRiskAlerts = userVenue
  ? new VenueRiskAlerts({ door: userVenue, store: new SqlRiskAlertStore(sql), notices: busRiskAlertNotices(bus), now: () => new Date() })
  : null;
const venueProfitLocks = userVenue
  ? new VenueProfitLocks({
      door: userVenue,
      store: new SqlProfitLockStore(sql),
      actions: new SqlPreparedActionStore(sql),
      notices: busProfitLockNotices(bus),
      ourAddresses: [parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS)?.address ?? '']
        .map((a) => a.trim().toLowerCase())
        .filter((a) => a !== ''),
      now: () => new Date(),
      readEveryMs: env.TRADE_PROFIT_LOCK_READ_EVERY_MS,
    })
  : null;
if (venueProtections && protectionEngineMs > 0) {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    Promise.all([
      venueProtections.tick(),
      venueEntryExits?.tick(),
      venueSpotConditionals?.tick(),
      venueAlgo?.tick(),
      venueRiskAlerts?.tick(),
      venueProfitLocks?.tick(),
    ])
      .catch((err: unknown) =>
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.protection_engine.tick_failed', message: String(err) })),
      )
      .finally(() => {
        busy = false;
      });
  }, protectionEngineMs).unref();
}
const ownRuleWatch =
  userVenue && env.TRADE_AGENT_KEY_SEED.trim() !== ''
    ? new OwnRuleWatch({
        door: userVenue,
        limits: dailyLossStore,
        coolDowns: coolDownStore,
        orderedSince: (venueId, since) => userVenueStore.orderedSince(venueId, since),
        tellStays: async (notice) => {
          await bus.publish('venueOrderStays', notice, { idempotencyKey: notice.noticeKey });
        },
        keys: new ServerAgentKeys({ store: serverAgentKeys, keySeed: env.TRADE_AGENT_KEY_SEED, now: () => new Date() }),
        now: () => new Date(),
        days: personDays,
      })
    : null;
if (ownRuleWatch && protectionEngineMs > 0) {
  // It counts whole days, so it has a turn of its own and never holds up a stop.
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    ownRuleWatch
      .tick()
      .catch((err: unknown) =>
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.own_rule_watch.tick_failed', message: String(err) })),
      )
      .finally(() => {
        busy = false;
      });
  }, protectionEngineMs).unref();
}
const balanceWatchMs = env.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS;
if (venueBalanceWatch && protectionEngineMs > 0 && balanceWatchMs > 0) {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    venueBalanceWatch
      .tick()
      .catch((err: unknown) =>
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.venue_balance_watch.tick_failed', message: String(err) })),
      )
      .finally(() => {
        busy = false;
      });
  }, balanceWatchMs).unref();
}
const walletWatchSource = walletWatchFromEnv(env);
if (walletWatchSource === null)
  process.stderr.write(
    logLine({
      level: 'warn',
      msg: 'trade.wallet_watch_unset',
      message: 'TRADE_WALLET_WATCH_* blank: money reaching a person own wallet sends no notice',
    }),
  );
const walletArrivalWatch =
  userVenue && walletWatchSource
    ? new WalletArrivalWatch({
        source: walletWatchSource,
        wallets: async () => {
          const venue = await userVenue.venue();
          return { test: isTestVenue(venue.venue), wallets: await userVenueStore.ownerSignedAccountsAll(venue.venue.id) };
        },
        publish: async (userId, notice) => {
          await bus.publish('walletArrivalConfirmed', { ...notice, userId }, { idempotencyKey: `${notice.transferKey}:${userId}` });
        },
        maxBlocks: 2_000n,
      })
    : null;
if (walletArrivalWatch && balanceWatchMs > 0) {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    walletArrivalWatch
      .tick()
      .catch((err: unknown) =>
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.wallet_arrival_watch.tick_failed', message: String(err) })),
      )
      .finally(() => {
        busy = false;
      });
  }, balanceWatchMs).unref();
}
const marginUseWatchMs = balanceWatchMs > 0 ? balanceWatchMs : protectionEngineMs;
if (userVenue && marginUseWatchMs > 0) {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    Promise.all([
      marginUseWatch
        .tick()
        .catch((err: unknown) =>
          process.stderr.write(logLine({ level: 'warn', msg: 'trade.margin_use_watch.tick_failed', message: String(err) })),
        ),
      urgentNoticeWatch
        .tick()
        .catch((err: unknown) =>
          process.stderr.write(logLine({ level: 'warn', msg: 'trade.urgent_notice_watch.tick_failed', message: String(err) })),
        ),
    ]).finally(() => {
      busy = false;
    });
  }, marginUseWatchMs).unref();
}
const liveRunTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const quantHalts = new StrategyHaltDesk({
  sql,
  approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
  byItself: userVenue?.byItself ?? null,
  now: () => new Date(),
});
const strategiesMayTrade = env.TRADE_STRATEGY_RUNS === 'on';
assertIdeasHaveLogin({ trade: strategiesMayTrade, url: env.TRADE_IDEAS_DATABASE_URL, isTest: isExplicitDevOrTest(process.env.APP_ENV) });
const ideasSql = env.TRADE_IDEAS_DATABASE_URL
  ? postgres(env.TRADE_IDEAS_DATABASE_URL, {
      infer: true,
      max: Math.min(4, env.DATABASE_POOL_MAX),
      backoff: databaseRetrySeconds,
      ...sslFor(env.TRADE_IDEAS_DATABASE_URL, env.DATABASE_SSL),
      connection: { search_path: 'trade,public', application_name: `${env.SERVICE_NAME}-ideas` },
      onnotice: () => undefined,
    })
  : sql;
if (ideasSql !== sql) await assertCannotRaise(ideasSql);
const strategyRuns =
  userVenue && agentAccountValues.asset !== null
    ? new SignalRuns({
        door: userVenue,
        runs: new SqlLiveRunStore(sql),
        store: new SignalStore(ideasSql, sql),
        personLimits: dailyLossStore,
        asset: agentAccountValues.asset,
        worstPriceBps: agentAccountValues.bounds.worstPriceBps,
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        largestOrder: strategiesMayTrade ? strategyOrderBound(env.TRADE_STRATEGY_MAX_ORDER_NOTIONAL) : null,
        asks: labWants(env.TRADE_LAB_URL),
        asksTrader: traderWants(env.TRADE_FOLLOW_URL),
        tellsEnded: followEnded(env.TRADE_FOLLOW_URL),
        isOn: strategiesMayTrade,
        now: () => new Date(),
      })
    : null;
const liveRuns = userVenue
  ? new LiveRuns({
      door: userVenue,
      store: new SqlLiveRunStore(sql),
      values: parseLiveRunValues(
        {
          TRADE_QUANT_LIVE: env.TRADE_QUANT_LIVE,
          TRADE_QUANT_LIVE_HEARTBEAT_MS: env.TRADE_QUANT_LIVE_HEARTBEAT_MS,
          APP_ENV: process.env.APP_ENV,
        },
        { asset: agentAccountValues.asset, keySeed: agentAccountValues.keySeed, bounds: agentAccountValues.bounds },
      ),
      // No strategy service is wired; live-run deployment refuses with 503 while halts and self-freeze stay active.
      strategies: null,
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      liveTier: (userId) => liveRunTier.tierOf(userId),
      halts: quantHalts,
      signals: strategyRuns,
      now: () => new Date(),
    })
  : null;
if (strategyRuns && isExplicitDevOrTest(process.env.APP_ENV))
  keepTelling(() =>
    observePositions(sql, strategyRuns, {
      now: () => new Date(),
      tell: async (seen) => {
        await bus.publish('assistantRunObserved', seen, { idempotencyKey: 'assistant-position:' + seen.runId + ':' + seen.exposure.at });
      },
    }),
  );
if (strategyRuns) keepTelling(() => tellEnded(sql, busRunEnded(bus, strategyRuns), () => new Date()));
if (strategyRuns) keepTelling(() => tellPermissionEnds(sql, busPermissionEnds(bus), () => new Date()));
await userVenueWiring.startAtBoot();
const builderFeeWiring = wireBuilderFees({
  sql,
  ledger,
  userVenue,
  userVenueDoors,
  leadersSharesAt: userVenueWiring.partnerDesk?.sharesAt,
  tellForgotten: userVenueWiring.partnerDesk?.tellForgotten,
  log: app.log,
});
const { builderFees } = builderFeeWiring;
const readPlatformPauses = () => platformPauses.snapshot();
const tradeOpsApprovals = currentTradingRestrictApprovals() ?? identityApprovalBook(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const ownAgentsDoor: OwnAgentsDoor | null =
  userVenue && ownAgentTrading && ownAgentRebalance
    ? {
        plans: new OwnAgentPlans({
          store: ownAgentPlanStore,
          events: ownAgentPlanStore,
          trading: ownAgentTrading,
          door: userVenue,
          rebalance: ownAgentRebalance,
          protections: venueProtections,
          venue: () => userVenue.venue(),
          gates: { liveTier: (userId) => protectionTier.tierOf(userId), freeze: protectionFreeze },
          platformPauses: readPlatformPauses,
          now: () => new Date(),
        }),
        results: {
          venue: () => userVenue.venue(),
          allowances: ownAgentAllowances,
          plans: ownAgentPlanStore,
          events: ownAgentPlanStore,
          now: () => new Date(),
        },
      }
    : null;
const strategyDoor =
  userVenue && liveRuns
    ? new StrategyDoor({
        door: userVenue,
        live: liveRuns,
        runs: new SqlLiveRunStore(sql),
        signals: strategyRuns,
        everything: new EverythingOff({
          paired: createConnectionControl(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
          byItself: userVenue.byItself,
          runs: liveRuns,
          others: otherSenders({
            parts: venueAlgo,
            plans: ownAgentsDoor?.plans ?? null,
            assistants: agentOrders,
            entries: venueSpotConditionals,
          }),
          still: asksStill({ wallets: env.TRADE_ONCHAIN_DESK_URL, payments: env.TRADE_PERSONAL_PAY_URL, signed: env.TRADE_MONEY_URL }),
        }),
        lab: labTests(env.TRADE_LAB_URL),
        follows: followStands(env.TRADE_FOLLOW_URL),
        review: isExplicitDevOrTest(process.env.APP_ENV) ? createReviewRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s) : null,
        builder: env.TRADE_USER_VENUE_BUILDER_ADDRESS.trim().toLowerCase() || null,
        asset: agentAccountValues.asset,
        now: () => new Date(),
      })
    : null;
export const appRouter = createTradeRouter(
  trade,
  tradingControls,
  wireTradeOpsAdmin({
    sql,
    approvals: tradeOpsApprovals,
    feeSchedule,
    vipProofKey: parseVipProofKey(env.TRADE_VIP_PROOF_KEY),
    chartFeed: {
      fallbackSources: parseFallbackSources(env.TRADE_CHART_FEED_FALLBACK_SOURCES),
      exportRowLimit: parseExportRowLimit(env.TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT),
    },
    venueDesk: { venue: userVenue ? () => userVenue.venue() : null, store: venueListings, notices: venueDelistingNotices },
    venueOrders: { venue: userVenue ? () => userVenue.venue() : null, store: new SqlPreparedActionStore(sql) },
    venueMarkets: async () => {
      if (!userVenue) return null;
      const venue = await userVenue.venue();
      const markets = await venue.markets(null);
      return {
        venueId: venue.venue.id,
        displayName: venue.venue.displayName,
        test: isTestVenue(venue.venue),
        markets: markets.value,
        asOf: markets.asOf,
      };
    },
  }),
  platformPauses,
  builderFees,
  { venue: userVenue ? () => userVenue.venue() : null, store: new SqlPreparedActionStore(sql) },
  agentDesk,
  quantHalts,
  {
    audit: (row, at) => writeOperatorAudit(sql, row, at),
    venue: userVenue ? () => userVenue.venue() : null,
    store: new SqlPreparedActionStore(sql),
    samples: venueMarginSamples,
    now: () => new Date(),
  },
  venueRiskAlerts,
  userVenue
    ? {
        venue: () => userVenue.venue(),
        account: (owner: string, subAccount: string | null) => userVenue.readableAccount(owner, subAccount),
        ownWallets: (userId: string, venueId: string) => userVenueStore.ownerSignedAccounts(userId, venueId),
        store: new SqlTradeJournalStore(sql),
        now: () => new Date(),
        warned: (key) => dailyLossStore.warned(key),
        cooledDown: (key) => coolDownStore.warned(key),
        doorActions: userVenueStore,
      }
    : null,
  venueDailyLoss,
  userVenue,
  venueProfitLocks,
  marginUseWatch,
  venueEntryExits,
  {
    coins: coinFactsReader(env.TRADE_COIN_FACTS_SOURCE),
    dayRates: dayRatesReader(env.TRADE_DAY_RATES_SOURCE),
    bigDates: bigDatesReader(env.TRADE_BIG_DATES_SOURCE),
    dayLines: userVenueWiring.dayLines,
  },
  venueCoolDowns,
  venueTradeLimits,
  ownAgentsDoor,
  venueConverts,
  userVenueRouter,
  userVenue
    ? new SharedTrades({
        venue: () => userVenue.venue(),
        account: (owner) => userVenue.account(owner),
        ownWallets: (userId, venueId) => userVenueStore.ownerSignedAccounts(userId, venueId),
        store: new SqlSharedTradeStore(sql),
        now: () => new Date(),
      })
    : null,
  async (copy) => {
    // A day that was over on the copy isn't over on the person's own account, which comes back here.
    await dailyLossStore.forgetReached(copy, new Date(copy.copiedAt));
    await bus.publish('venueCopyClosed', copy, { idempotencyKey: `${copy.copyKey}:${copy.userId}` });
  },
  new SqlKeptMonthsStore(sql),
  userVenue
    ? {
        working: stillWorking({
          uses: [venueSpotConditionals, venueProtections],
          waitingFor: (userId, owner) => venueEntryExits?.waitingFor(userId, owner) ?? Promise.resolve(0),
          liveRuns: new SqlLiveRunStore(sql),
          plans: ownAgentPlanStore,
        }),
        strategies: strategyRuns ? (whose) => strategyRuns.store.working(whose) : undefined,
        told: new ReachedByAccount(sql),
      }
    : null,
  strategyDoor,
  new SqlTradeNotesStore(sql),
  new FreezeLeft({ doors: userVenueDoors, signed: userVenueStore, store: new SqlFreezeLeftStore(sql), now: () => new Date() }),
  protectionEngineMs > 0 && venueProtections ? venueAlgo : null,
  walkAways,
  new SqlTradeChecksStore(sql),
);
export type AppRouter = typeof appRouter;
const edgeContext = createEdgeContext({
  secret: env.EDGE_PRINCIPAL_SECRET,
  ...edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  ...(doorS2s ? { serviceVerifier: doorS2s.verifier, s2sMode: doorS2s.mode } : {}),
  bodyBindMode: 'require',
});
const personOf = createRequestEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });
installOwnWalletGuard(app, { wallets: userVenueWiring.ownWallets, principalOf: (req) => personOf(req).principal });
const subscriptions: Subscription[] = [];
const freezeConsumers = {
  liveRuns,
  agentOrders,
  ownAgentTrading,
  venueProtections,
  venueSpotConditionals,
  venueAlgo,
};
const freezeWords = [
  await subscribeSelfFreeze(bus, freezeConsumers),
  await subscribeSupportAccountFreeze(bus, freezeConsumers),
  await subscribeStaffAccountFreeze(bus, freezeConsumers),
];
subscriptions.push(...freezeWords);
void caughtUp(freezeWords, { withinMs: 60_000 }).then((isDone) => {
  if (!isDone) app.log.warn('freezes from before this start still wait; strategies are watched again all the same');
  liveRuns?.supervise();
});
const venueMoneyJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'venue money job tick failed') });
builderFeeWiring.scheduleJobs(venueMoneyJobs);
userVenueWiring.partnerDesk?.schedule(venueMoneyJobs, userVenueDoors);
const feedWatch = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'feed watch tick failed') });
feedWatch.every('feed-watch', FEED_WATCH_INTERVAL_MS, async () => {
  const r = await runFeedWatchTick(sql);
  if (r.drops > 0 || r.reconnects > 0) app.log.info({ ...r }, 'feed watch wrote journal rows');
});
const feeTierJobs = startFeeTierJobs({
  sql,
  scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
  bootSchedule: feeSchedule,
  intervalMs: env.TRADE_FEE_TIER_JOBS_INTERVAL_MS,
  onError: (name, err) => app.log.error({ err, job: name }, 'fee tier snapshot tick failed'),
  onResult: (r) => {
    if (r.outcome === 'written') app.log.info({ instant: r.instant, accounts: r.accounts }, 'fee tier snapshot written');
  },
});
const ownAgentPlans = ownAgentsDoor?.plans;
const planJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'plan tick failed') });
if (env.TRADE_ALGO_JOBS_ENABLED && ownAgentPlans)
  planJobs.every('trade.own_agent_plan_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => ownAgentPlans.tick());
app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async (_req, reply) => {
  try {
    await sql`SELECT 1 FROM trade.markets LIMIT 1`;
  } catch (err) {
    app.log.warn({ err }, 'not ready: the trade database did not answer');
    return reply.code(503).send({ ready: false, reason: 'the trade database did not answer' });
  }
  // Nobody knows is a third answer: svc-edge tells people whether they can trade.
  const newOrders = await newOrdersStop.stands().then(
    (stopped) => (stopped ? 'stopped' : 'open'),
    () => 'unknown',
  );
  return { ready: true, newOrders };
});
registerPublicRest(app, {
  markets: (limit) => trade.markets(limit),
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  publishedFeeRates: async (markets) => {
    const schedule = await feeScheduleAt(sql, feeSchedule, new Date());
    if (schedule.published !== true) return null;
    return new Map(Object.entries(presentAccountFees(markets, schedule)).map(([symbol, row]) => [symbol, row]));
  },
  chartOwnerValues: chartOwnerValuesPublicReader(sql),
  chartFeedGate: chartFeedCandleGate(sql),
  publicTape: (marketId, limit, sinceMs) => trade.publicTape(marketId, limit, sinceMs),
  candles: (marketId, timeframe, limit, sinceMs) => trade.candles(marketId, timeframe, limit, sinceMs),
  lifecycleForMarket: (market) => trade.marketLifecycleSnapshot(market),
  maintenanceBoard: createMarketMaintenanceReader({ notifyUrl: env.NOTIFY_URL }),
  pairRiskForMarkets: async (markets) => {
    const risks = await currentRiskForMarkets(
      sql,
      markets.map((m) => m.id),
    );
    return new Map(markets.map((m) => [m.id, presentPairRisk(m, risks.get(m.id) ?? null, env.TRADE_MARKET_SLIPPAGE_CAP_BPS)]));
  },
  onPairRulesReadError: (err) => app.log.warn({ err }, 'GET /api/v1/markets: pair rules read failed; pairRules/pairHalt null'),
  futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
  ...(userVenue ? { venueSpotMarkets: async () => (await userVenue.markets()).value } : {}),
});
registerQuantLiveDeployRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  pin: env.TRADE_QUANT_LIVE_DEPLOY_PIN,
});
registerFeeTierRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  sql,
  scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
  bootSchedule: feeSchedule,
  snapshotsRunning: env.TRADE_FEE_TIER_JOBS_INTERVAL_MS !== null && env.TRADE_FEE_TIER_JOBS_INTERVAL_MS > 0,
});
setInterval(() => {
  endExpiredPasses(sql, new Date()).catch((err: unknown) =>
    process.stderr.write(logLine({ level: 'warn', msg: 'trade.tier_passes.end_failed', message: String(err) })),
  );
}, 5_000).unref();
registerVipRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  store: new VipApplicationStore(sql, parseVipProofKey(env.TRADE_VIP_PROOF_KEY)),
  scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
});
registerMarketLifecycleRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  store: marketLifecycleStore,
  installRawBody: false,
});
registerTestAgeDoor(app, {
  open: testAgeDoor,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  subjects: {
    'daily-loss-limit': ageDailyLossLimit(sql),
    'cool-down': ageCoolDown(sql),
    'trade-limit': ageTradeLimit(sql),
    'profit-lock': ageProfitLock(sql),
  },
  installRawBody: false,
});
registerAlertDoor(
  app,
  strategiesMayTrade && strategyRuns ? { runs: new SqlLiveRunStore(sql), store: strategyRuns.store, now: () => new Date() } : null,
);
registerPrivateRest(app, {
  userVenueSlippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
  userVenueSpreadLimitBps: env.TRADE_MARKET_SPREAD_LIMIT_BPS,
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  openOrders: (principal, marketId, limit) => trade.openOrders(principal, marketId, limit),
  adminOpenOrders: (principal, limit) => trade.adminOpenOrders(principal, limit),
  orderHistory: (principal, input) => trade.orderHistory(principal, input),
  getOrder: (principal, orderId) => trade.getOrder(principal, orderId),
  orderFills: (principal, orderId, limit) => trade.fillsForOrder(principal, orderId, limit),
  ordersFills: (principal, orderIds) => trade.everyFillOfOrders(principal, orderIds),
  orderAmendments: (principal, orderId) => trade.orderAmendments(principal, orderId),
  myFills: (principal, limit, marketId, sinceMs) => trade.myFills(principal, limit, marketId, sinceMs),
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  marketById: (marketId) => trade.marketById(marketId),
  markets: (limit) => trade.markets(limit),
  feeSchedule,
  feeScheduleNow: () => feeScheduleAt(sql, feeSchedule, new Date()),
  feeTier: (userId, schedule) => feeTierAt(sql, schedule, userId, new Date()),
  feeDiscountBps: async (userId) => (await perks.perksOf(userId)).feeDiscountBps,
  now: () => new Date(),
  lifecycleForMarket: (market) => trade.marketLifecycleSnapshot(market),
  hasOpenOwnPositions: async (principal) =>
    (await sql`SELECT 1 FROM trade.positions WHERE user_id = ${principal.userId} AND status IN ('open', 'closing') LIMIT 1`).length > 0,
  userBalances: (userId) => ledger.balances('user', userId),
  subAccountBalances: (subAccountId) => ledger.balances('subaccount', subAccountId),
  userVenue: userVenueRouter,
  groups: userVenueWiring.groups,
  agentAccounts,
  agentOrders,
  agentActivity,
  ownAgentTrading,
  ownAgentRebalance,
  venueProtections,
  venueSpotConditionals,
  venueAlgo,
  liveRuns,
  venueConverts,
  venueDeskUsers,
  venueMarginSamples: userVenueRouter ? venueMarginSamples : null,
  venueBuilderFees: userVenueRouter ? builderFees.ofUser : null,
  ledgerPages,
  stopTriggers: sqlStopTrigger(sql),
  ocoExits: (ids) => readOcoIntents(sql, ids),
  orderLinks: (ids) => readOrderLinks(sql, ids),
  orderHolds: (orders) => readOrderHolds(sql, orders),
  findClientOrder: (principal, input) => trade.findClientOrder(principal, input),
  placeOrder: (principal, input) => trade.placeOrder(principal, input),
  cancelOrder: (principal, orderId) => trade.cancelOrder(principal, orderId),
});
await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => ({ ...edgeContext(req), callerIp: String(req.headers['x-intafaced-client-ip'] ?? '') }),
    onError: ({ path, type, error }) => logTrpcServerFault(app.log, { path, type, error }),
  } satisfies FastifyTRPCPluginOptions<TradeRouter>['trpcOptions'],
});
await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  {
    port: env.HTTP_PORT,
    planJobs: planJobs.list(),
    venueMoneyJobs: venueMoneyJobs.list(),
    trpc: true,
  },
  'svc-trade ready',
);
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      venueMoneyJobs.stopAll();
      feeTierJobs.stop();
      feedWatch.stopAll();
      planJobs.stopAll();
      const since = Date.now();
      await closeWhenAnswered(app, 50, { waitMs: READS_MS, writes: writes.count });
      const answered = Date.now();
      for (const subscription of subscriptions) await subscription.unsubscribe();
      await bus.close();
      const heard = Date.now();
      await Promise.all([...new Set([sql, ideasSql])].map((one) => one.end({ timeout: 5 })));
      // Whoever ends late is killed after 10 s, with everybody at the door of the new version: this says which part took it.
      app.log.info({ answeredMs: answered - since, eventsMs: heard - answered, databaseMs: Date.now() - heard }, 'svc-trade ended');
      process.exit(0);
    })();
  });
}
