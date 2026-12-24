import { coinFactsReader } from './market-facts/coin-facts.js';
import { headlinesReader } from './market-facts/headlines.js';
import { optionQuoteSource, optionsVolumeReader } from './spot/options-outside-quotes.js';
import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { createIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { createIdentityOperationDecisionClient } from '@intafaced/contracts/operation-identity-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { createStepUpCheck } from '@intafaced/contracts/step-up-check';
import { loadBotVerificationPolicy } from './algo/bots-verification.js';
import { TradingControls } from './controls/trading-controls.js';
import { createLiveTradingOperator } from './controls/identity-port.js';
import { createApiKeyRotationClient } from './account/api-key-rotation-rest.js';
import { JetStreamEventBus, type Subscription } from '@intafaced/events';
import { busCopyNotices } from './copy/copy-notices.js';
import { assertNoLocalTestFixtures, edgeTrustFromEnv } from '@intafaced/config';
import { env } from './env.js';
import { parseOptionTestQuotes } from './spot/options-test-quotes.js';
import { registerPaperOptionPreviewRest } from './spot/paper-option-preview-rest.js';
import { parsePaperOptionTestMarks, parsePaperOptionsStartBalance } from './spot/paper-options.js';
import { TradeService } from './spot/trade-service.js';
import { readOcoIntents } from './spot/oco-intent.js';
import { readOrderLinks } from './spot/order-links.js';
import { readOrderHolds } from './spot/order-holds.js';
import { createMarketMaintenanceReader } from './market-maintenance-read.js';
import { createRankPerksClient } from './spot/rank-perks.js';
import { createLedgerClient } from './ledger-client.js';
import { createLedgerPages } from './statements/ledger-history.js';
import { VenueStatements } from './venue/venue-statements.js';
import { VenueMarginSamples } from './venue/venue-margin-samples.js';
import { StatementExports } from './statements/statement-export.js';
import { registerClosureCheck } from './closure/closure-check.js';
import { registerLeadCheck } from './copy/lead-api.js';
import { subscribeSelfFreeze, subscribeStaffAccountFreeze, subscribeSupportAccountFreeze } from './self-freeze-events.js';
import { createTradeRouter, type TradeRouter } from './router.js';
import { OwnAgentPlans } from './venue/own-agent-plans.js';
import { OwnRuleWatch } from './venue/own-rule-watch.js';
import type { OwnAgentsDoor } from './venue/own-agents-router.js';
import { identityApprovalBook } from './admin/identity-approval.js';
import { LeadDesk, parseLeadMinVenueUsdc, parseLeadReapplyWait } from './copy/lead-applications.js';
import { parseLeadDailyBuyCap, parseLeadPairHolding } from './copy/lead-trading.js';
import { leadFollowing, leadVenueUsdc } from './copy/lead-conditions.js';
import { SignalDesk, parseSignalMaxAge, parseSignalWebhookDays } from './signals/signal-desk.js';
import { registerSignalIntake } from './signals/intake-rest.js';
import { createLiveTierClient } from './signals/live-tier.js';
import { PlatformPauseDesk, sameSymbol } from './copy/platform-pauses.js';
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
import { memoryOutcomeCatalogue, registerOutcomesRest } from './outcomes-rest.js';
import { riskPass } from './controls/risk-pass.js';
import { registerGreeksWhatIfRest } from './greeks/what-if-rest.js';
import { registerDeltaHedgeRest } from './greeks/delta-hedge-rest.js';
import { registerQuantLiveDeployRest } from './quant/live-deploy-rest.js';
import { registerFeeTierRest } from './spot/fee-tier-rest.js';
import { registerTierPassGrant } from './spot/tier-pass-internal.js';
import { endExpiredPasses } from './spot/tier-passes.js';
import { registerVipRest } from './spot/vip-rest.js';
import { installRouteInventory } from './route-inventory.js';
import { SqlPreparedActionStore } from './venue/prepared-action-store.js';
import { SharedTrades, SqlSharedTradeStore } from './venue/shared-trades.js';
import { SqlTradeJournalStore } from './venue/trade-journal-store.js';
import { UserVenueDoorError, parseBuilderFee } from './venue/user-venue-door.js';
import { wireUserVenue } from './venue/wire.js';
import { wireVenueAgents } from './venue/agents-wire.js';
import { SqlAgentConnectionStore } from './venue/agent-connection-store.js';
import { installAgentKeyConfinement, isConfinedAgentKey } from './venue/agent-key-confinement.js';
import { LiveRuns, parseLiveRunValues } from './quant/live-run/live-runs.js';
import { StrategyHaltDesk } from './quant/live-run/halts.js';
import { createIdentityFreezeRead, createQuantStrategySource } from './quant/live-run/ports.js';
import { SqlLiveRunStore } from './quant/live-run/sql-store.js';
import { VenueProtections } from './venue/protections.js';
import { SqlEngineProtectionStore } from './venue/protection-store.js';
import { SqlEntryExitStore } from './venue/entry-exit-store.js';
import { busEntryExitNotices, VenueEntryExits } from './venue/entry-exits.js';
import { ServerAgentKeys, SqlServerAgentKeyStore } from './venue/server-agent-keys.js';
import { VenueAutoTopUp } from './venue/auto-top-up.js';
import { SqlAutoTopUpStore } from './venue/auto-top-up-store.js';
import { AccountPace, accountPaceSetting } from './venue/account-pace.js';
import { installRequestLane } from './venue/venue-lane.js';
import { BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE, VenueBalanceWatch } from './venue/balance-watch.js';
import { WalletArrivalWatch, walletWatchFromEnv } from './venue/wallet-arrival-watch.js';
import { ActiveUsers, VENUE_DESK_ACTIVE_MS } from './venue/active-users.js';
import { SqlBalanceWatchStore } from './venue/balance-watch-store.js';
import { busRiskAlertNotices, VenueRiskAlerts } from './venue/risk-alerts.js';
import { MarginUseLevelsUnsetError, MarginUseWatch, marginUseLevels } from './venue/margin-use-watch.js';
import { SqlMarginUseStore } from './venue/margin-use-store.js';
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
import { routingReport } from './venue/routing-report.js';
import { claimReader, wireBuilderFees } from './builder-fee/wire.js';
import { runVenueFeeShares } from './copy/venue-fee-share.js';
import { SqlVenueFeeShareStore } from './copy/venue-fee-share-store.js';
import { sqlCopyShares } from './copy/my-copy-fees.js';
import { VenueRefusalError, isTestVenue } from '@intafaced/venue-contracts';
import {
  parseDataTerms,
  parseDeveloperHosts,
  parseRegionalRule,
  parseBotPolicy,
  parseDeveloperStreamHosts,
  registerDeveloperPortalRest,
} from './developer-portal-rest.js';
import { VipApplicationStore, parseVipProofKey } from './spot/vip-applications.js';
import { assertMakerRebatesPayable, parseFeeScheduleJson } from './spot/fee-schedule.js';
import { feeScheduleAt } from './spot/fee-schedule-store.js';
import { feeTierAt } from './spot/fee-tier-store.js';
import { sqlVenueAdlAcks } from './venue/venue-adl-acks.js';
import { currentRiskForMarkets } from './admin/risk.js';
import { presentPairRisk } from './spot/pair-rules.js';
import { writeOperatorAudit } from './admin/common.js';
import { createCopyLeaderFixturesStore } from './agents/copy-leader-fixtures-store.js';
import { registerCopyLeaderFixturesRoutes } from './agents/copy-leader-fixtures-routes.js';
import { SqlHistoryDatasets } from './spot/history-datasets.js';
import { startHistoryJobs } from './spot/history-jobs.js';
import { SqlVenueHistory } from './spot/venue-history.js';
import { FEED_WATCH_INTERVAL_MS, runFeedWatchTick } from './admin/feed-health.js';
import { startFeeTierJobs } from './spot/fee-tier-jobs.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { parseCopyFeeShareLawJson, parseCopyJurisdictionLawJson } from './copy/fee-share-law.js';
import { parseCopyMinTier } from './copy/follow-gate.js';
import { parseCopyMinInvestment, parseCopyOwnerDay } from './copy/follow-rules.js';
import { CopyService } from './copy/copy-service.js';
import { CopyError } from './copy/errors.js';
import { loadGridPolicy } from './grid/policy.js';
import { VenueGrid } from './grid/venue-grid.js';
import { SqlVenueGridStore } from './grid/venue-grid-store.js';
import { RecurringBuys } from './recurring/recurring-buys.js';
import { loadRecurringTopUpCap } from './recurring/policy.js';
import { busRecurringNotices } from './recurring/notices.js';
import { SqlRecurringStore, ageRecurringBuy } from './recurring/store.js';
import { SqlCopyFollowStore } from './copy/follow-store.js';
import { SqlMirrorEventLog } from './copy/mirror-events.js';
import { sqlLeaderDirectory } from './copy/leader-directory.js';
import { sqlFollowResultMeta } from './copy/follow-result.js';
import { VenueCopy, SqlVenueFollowStore, isVenueLeaderFillId, sqlPlacedMirrors } from './copy/venue-copy.js';
import { parseCopyPlaceMirrorFlag } from './copy/auto-mirror-place.js';
import { createJobHost } from './futures/job-host.js';
import { SqlMarketLifecycleAuthority, SqlMarketLifecycleEvidenceStore, assertNoLocalTestLifecycleRows } from './market-lifecycle.js';
import { registerMarketLifecycleRoutes } from './market-lifecycle-routes.js';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { registerTestAgeDoor } from './test-age-door.js';
import { logTrpcServerFault } from './trpc-error-log.js';
import { installTradeErrorHandler } from './error-handler.js';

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

const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'trade,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});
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
const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000 });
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
registerClosureCheck(app, { sql, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
const botVerification = loadBotVerificationPolicy({
  TRADE_BOTS_VERIFICATION: env.TRADE_BOTS_VERIFICATION,
  TRADE_BOTS_VERIFICATION_LEVEL: env.TRADE_BOTS_VERIFICATION_LEVEL,
});
const optionsTestQuotes = parseOptionTestQuotes(env.TRADE_OPTIONS_TEST_QUOTES, process.env.APP_ENV);
const trade = new TradeService(sql, {
  accountAdmission: tradingControls,
  marketLifecycle,
  futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
  optionsSettlementAssetLaw: env.TRADE_OPTIONS_SETTLEMENT_ASSET_LAW,
  optionsTestQuotes,
  optionsQuoteSource: optionQuoteSource(env.TRADE_OPTIONS_QUOTE_SOURCE),
  paperOptionsStartBalance: parsePaperOptionsStartBalance(env.TRADE_PAPER_OPTIONS_START_BALANCE),
  paperOptionMarks: parsePaperOptionTestMarks(env.TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS, process.env.APP_ENV),
  futuresEnabled: env.TRADE_FUTURES_ENABLED,
  bus,
  feeSchedule,
});
const copyFeeShareLaw = parseCopyFeeShareLawJson(env.TRADE_COPY_FEE_SHARE_LAW);
const copyJurisdictionLaw = parseCopyJurisdictionLawJson(env.TRADE_COPY_JURISDICTION_LAW);
const copyMinTier = parseCopyMinTier(env.TRADE_COPY_MIN_TIER);
const copyMinInvestment = parseCopyMinInvestment(env.TRADE_COPY_MIN_INVESTMENT);
const copyOwnerDay = parseCopyOwnerDay(env.TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES);
const copyStore = new SqlCopyFollowStore(sql);
const leaderDirectory = sqlLeaderDirectory(sql, { now: () => new Date(), feeShareLaw: copyFeeShareLaw });
registerLeadCheck(app, { read: (userId) => leaderDirectory.leadListing(userId), secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
const stepUp = createStepUpCheck({
  service: 'svc-trade',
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
const userVenueWiring = wireUserVenue({ app, sql, bus, stepUp, perks, outS2s, doorS2s });
const {
  userVenueDoors,
  userVenue,
  userVenueRouter,
  userVenueStore,
  venueListings,
  venueDelistingNotices,
  venueSellQuotes,
  venueConverts,
  dailyLossStore,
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
  agentAccountStore,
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
const venueEntryExits = userVenue
  ? new VenueEntryExits({
      door: userVenue,
      store: new SqlEntryExitStore(sql),
      keys: new ServerAgentKeys({ store: serverAgentKeys, keySeed: env.TRADE_AGENT_KEY_SEED, now: () => new Date() }),
      notices: busEntryExitNotices(bus),
      closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
      liveTier: (userId) => protectionTier.tierOf(userId),
      freeze: protectionFreeze,
      now: () => new Date(),
    })
  : null;
const venueProtections =
  userVenue && venueEntryExits
    ? new VenueProtections({
        door: userVenue,
        entryExits: venueEntryExits,
        store: new SqlEngineProtectionStore(sql),
        keys: serverAgentKeys,
        keySeed: env.TRADE_AGENT_KEY_SEED,
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        liveTier: (userId) => protectionTier.tierOf(userId),
        freeze: protectionFreeze,
        now: () => new Date(),
      })
    : null;
let venueAlgoRef: VenueAlgoOrders | null = null;
const venueSpotConditionals = userVenue
  ? new VenueSpotConditionals({
      door: userVenue,
      store: new SqlSpotConditionalStore(sql),
      keys: serverAgentKeys,
      activeAlgoCount: (userId, owner) => venueAlgoRef?.activeCountForOwner(userId, owner) ?? Promise.resolve(0),
      cancelAlgosForOwner: (userId, owner, reason) => venueAlgoRef?.cancelForOwner(userId, owner, reason) ?? Promise.resolve(),
      keySeed: env.TRADE_AGENT_KEY_SEED,
      liveTier: (userId) => protectionTier.tierOf(userId),
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      now: () => new Date(),
    })
  : null;
const platformPauses = new PlatformPauseDesk({
  sql,
  approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
  now: () => new Date(),
  leaderUserIdByRef: (leaderRef) => leaderDirectory.resolveLeaderId(undefined, leaderRef).catch(() => null),
  // Bots and copies run on the venue's markets, most of which are not in our own list.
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
        agent: venueSpotConditionals,
        pauses: platformPauses,
        now: () => new Date(),
      })
    : null;
venueAlgoRef = venueAlgo;
const venueAutoTopUp = userVenue
  ? new VenueAutoTopUp({
      door: userVenue,
      store: new SqlAutoTopUpStore(sql),
      keys: serverAgentKeys,
      keySeed: env.TRADE_AGENT_KEY_SEED,
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      now: () => new Date(),
    })
  : null;
const venueDeskUsers = new ActiveUsers(VENUE_DESK_ACTIVE_MS);
const venueBalanceWatch = userVenue
  ? new VenueBalanceWatch({
      venue: () => userVenue.venue(),
      accounts: (venueId) => userVenueStore.ownerSignedAccountsAll(venueId),
      onDesk: {
        users: () => venueDeskUsers.active(),
        accountsOf: (venueId, userId) => userVenueStore.ownerSignedAccounts(userId, venueId),
      },
      store: new SqlBalanceWatchStore(sql),
      pace: new AccountPace(
        accountPaceSetting(env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, 'TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE') ??
          BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE,
        () => new Date(),
      ),
      publish: async (userId, change) => {
        await bus.publish('venueBalanceChanged', { ...change, userId }, { idempotencyKey: `${change.changeId}:${userId}` });
      },
      publishFill: async (userId, fill) => {
        marginUseWatch.filled(fill);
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
    process.stderr.write(`${JSON.stringify({ level: 'warn', msg: err.code, message: err.message })}\n`);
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
const venueDailyLoss = userVenue ? new VenueDailyLossLimits({ door: userVenue, store: dailyLossStore, now: () => new Date() }) : null;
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
const protectionEngineMs = /^\d+$/.test(env.TRADE_PROTECTION_ENGINE_INTERVAL_MS.trim())
  ? Number(env.TRADE_PROTECTION_ENGINE_INTERVAL_MS.trim())
  : 0;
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
      venueAutoTopUp?.tick(),
      venueRiskAlerts?.tick(),
      venueProfitLocks?.tick(),
    ])
      .catch((err: unknown) =>
        process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.protection_engine.tick_failed', message: String(err) })}\n`),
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
        keys: new ServerAgentKeys({ store: serverAgentKeys, keySeed: env.TRADE_AGENT_KEY_SEED, now: () => new Date() }),
        now: () => new Date(),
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
        process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.own_rule_watch.tick_failed', message: String(err) })}\n`),
      )
      .finally(() => {
        busy = false;
      });
  }, protectionEngineMs).unref();
}
const balanceWatchMs = /^\d+$/.test(env.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS.trim())
  ? Number(env.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS.trim())
  : protectionEngineMs;
if (venueBalanceWatch && protectionEngineMs > 0 && balanceWatchMs > 0) {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    venueBalanceWatch
      .tick()
      .catch((err: unknown) =>
        process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.venue_balance_watch.tick_failed', message: String(err) })}\n`),
      )
      .finally(() => {
        busy = false;
      });
  }, balanceWatchMs).unref();
}
const walletWatchSource = walletWatchFromEnv(env);
if (walletWatchSource === null)
  process.stderr.write(
    `${JSON.stringify({ level: 'warn', msg: 'trade.wallet_watch_unset', message: 'TRADE_WALLET_WATCH_* blank: money reaching a person own wallet sends no notice' })}\n`,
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
        process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.wallet_arrival_watch.tick_failed', message: String(err) })}\n`),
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
    marginUseWatch
      .tick()
      .catch((err: unknown) =>
        process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.margin_use_watch.tick_failed', message: String(err) })}\n`),
      )
      .finally(() => {
        busy = false;
      });
  }, marginUseWatchMs).unref();
}
const liveRunTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const quantHalts = new StrategyHaltDesk({
  sql,
  approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
  now: () => new Date(),
});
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
      strategies: env.QUANT_URL.trim() ? createQuantStrategySource(env.QUANT_URL.trim()) : null,
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      liveTier: (userId) => liveRunTier.tierOf(userId),
      halts: quantHalts,
      now: () => new Date(),
    })
  : null;
liveRuns?.supervise();
await userVenueWiring.startAtBoot();
const builderFeeWiring = wireBuilderFees({ sql, ledger, userVenue, userVenueDoors, log: app.log });
const { builderFees } = builderFeeWiring;
const readPlatformPauses = () => platformPauses.snapshot();
const venueCopy =
  userVenue && agentOrders
    ? new VenueCopy({
        venue: () => userVenue.venue(),
        orders: agentOrders,
        accounts: agentAccountStore,
        actions: userVenueStore,
        bindings: new SqlVenueFollowStore(sql),
        copyStore,
        placedMirrors: sqlPlacedMirrors(sql),
        resultMeta: sqlFollowResultMeta(sql),
        slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
        admitCopy: (principal, businessId, payload, parent) =>
          trade.admitAccountOperation(principal, riskPass('copy.mirror', 'not_an_order_on_our_book'), businessId, payload, parent),
      })
    : null;
const copy = new CopyService(ledger, {
  ...(venueCopy ? { venueFollows: venueCopy } : {}),
  ...(venueCopy
    ? {
        myCopyFees: {
          copiedFills: (followerId: string) => venueCopy.copiedFills(followerId),
          venueLabel: () => venueCopy.venueLabel(),
          shares: sqlCopyShares(sql),
          leadName: (leaderId: string) => leaderDirectory.listingName(leaderId),
          now: () => new Date(),
        },
      }
    : {}),
  stepUp,
  platformPauses: readPlatformPauses,
  notices: busCopyNotices(bus),
  accountAdmission: tradingControls,
  feeShareLaw: copyFeeShareLaw,
  jurisdictionLaw: copyJurisdictionLaw,
  minTier: copyMinTier,
  minInvestment: copyMinInvestment,
  ownerDay: copyOwnerDay,
  store: copyStore,
  directory: leaderDirectory,
  ...(venueCopy
    ? {
        placeFollowerOrder: (principal, input) => venueCopy.placeMirror(principal, input),
        flattenCopyPosition: async (principal, input) => {
          const flattened = await venueCopy.flatten(principal, input);
          if (!flattened)
            throw new CopyError('This follow has no account on the venue, so there is nothing to close', 'trade.copy_unavailable');
          return flattened;
        },
        copyClose: venueCopy.closePort(),
        copiedPositions: async (input) => (await venueCopy.positions(input)) ?? [],
        listLeaderFillsSince: (leaderId, after, limit) => venueCopy.leaderFillsSince(leaderId, after, limit),
        lookupLeaderFill: async (fillId, leaderId) =>
          isVenueLeaderFillId(fillId) && leaderId ? venueCopy.leaderFill(fillId, leaderId) : null,
        inspectMarket: (symbol: string) => venueCopy.inspectMarket(symbol).catch(() => null),
      }
    : {}),
  sql,
  mirrorEvents: new SqlMirrorEventLog(sql),
});
const venueGridTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const venueGrid = userVenue
  ? new VenueGrid({
      door: userVenue,
      store: new SqlVenueGridStore(sql),
      keys: serverAgentKeys,
      policy: loadGridPolicy(process.env),
      verification: () => botVerification,
      keySeed: env.TRADE_AGENT_KEY_SEED,
      liveTier: (userId) => venueGridTier.tierOf(userId),
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      platformPauses: readPlatformPauses,
      now: () => new Date(),
    })
  : null;
const recurringBuys = userVenue
  ? new RecurringBuys({
      door: userVenue,
      store: new SqlRecurringStore(sql),
      keys: serverAgentKeys,
      verification: () => botVerification,
      keySeed: env.TRADE_AGENT_KEY_SEED,
      liveTier: (userId) => venueGridTier.tierOf(userId),
      freeze: createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
      notices: busRecurringNotices(bus, (message, fields) => app.log.warn(fields, message)),
      platformPauses: readPlatformPauses,
      topUpCap: loadRecurringTopUpCap(process.env),
      now: () => new Date(),
    })
  : null;
const signalLiveTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const signalDesk = new SignalDesk({
  sql,
  now: () => new Date(),
  venueMarkets: async () => (userVenue ? (await userVenue.markets()).value.map((m) => m.symbol) : null),
  liveTier: (userId) => signalLiveTier.tierOf(userId),
  admitStart: (principal, businessId, payload) =>
    trade.admitAccountOperation(principal, riskPass('strategy.start', 'not_an_order_on_our_book'), businessId, payload),
  admitAlert: (principal, businessId, payload, webhookId) =>
    tradingControls.admitStanding(
      principal.userId,
      webhookId,
      riskPass('order.place', 'not_an_order_on_our_book'),
      businessId,
      payload,
      'svc-trade',
    ),
  prepareOrder: async (principal, input) => {
    if (!userVenue) return { ok: false, code: 'trade.user_venue_off' };
    try {
      const answer = await userVenue.prepare(
        principal,
        { owner: input.owner, signer: { role: 'owner', address: input.owner }, intent: input.intent },
        { ownWorstPrice: true },
      );
      return { ok: true, actionKey: answer.actionKey, venueClientOrderId: answer.prepared.venueClientOrderId ?? null };
    } catch (err) {
      if (err instanceof UserVenueDoorError) return { ok: false, code: err.code };
      if (err instanceof VenueRefusalError) return { ok: false, code: `venue.${err.refusal.code}` };
      throw err;
    }
  },
  maxAlertAgeSeconds: parseSignalMaxAge(env.TRADE_SIGNAL_MAX_ALERT_AGE_SECONDS),
  webhookDays: parseSignalWebhookDays(env.TRADE_SIGNAL_WEBHOOK_DAYS),
});
registerSignalIntake(app, signalDesk);
const tradeOpsApprovals = currentTradingRestrictApprovals() ?? identityApprovalBook(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const leadDesk = new LeadDesk({
  sql,
  approvals: tradeOpsApprovals,
  directory: leaderDirectory,
  now: () => new Date(),
  reapplyWaitSeconds: parseLeadReapplyWait(env.TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS),
  minVenueUsdc: parseLeadMinVenueUsdc(env.TRADE_COPY_LEAD_MIN_VENUE_USDC),
  following: (userId) => leadFollowing({ follows: copyStore, directory: leaderDirectory }, userId),
  venueUsdc: (userId) => leadVenueUsdc({ venue: userVenue ? () => userVenue.venue() : null, store: userVenueStore }, userId),
  limits: {
    dailyBuyCap: parseLeadDailyBuyCap(env.TRADE_COPY_LEAD_DAILY_BUY_CAP),
    pairHolding: parseLeadPairHolding(env.TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS),
  },
  ownerDay: copyOwnerDay,
});
const ownAgentsDoor: OwnAgentsDoor | null =
  userVenue && ownAgentTrading && ownAgentRebalance
    ? {
        plans: new OwnAgentPlans({
          store: ownAgentPlanStore,
          events: ownAgentPlanStore,
          trading: ownAgentTrading,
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
export const appRouter = createTradeRouter(
  trade,
  copy,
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
    venueRouting:
      userVenueDoors.length > 0 ? (from, to) => routingReport({ doors: userVenueDoors, store: userVenueStore }, from, to) : null,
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
  leadDesk,
  platformPauses,
  builderFees,
  { venue: userVenue ? () => userVenue.venue() : null, store: new SqlPreparedActionStore(sql) },
  signalDesk,
  agentDesk,
  quantHalts,
  venueGrid,
  recurringBuys,
  venueAutoTopUp,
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
    headlines: headlinesReader(env.TRADE_HEADLINES_SOURCE),
    optionsVolume: optionsVolumeReader(env.TRADE_OPTIONS_QUOTE_SOURCE),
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
const subscriptions: Subscription[] = [];
const freezeConsumers = {
  liveRuns,
  agentOrders,
  ownAgentTrading,
  recurringBuys,
  venueGrid,
  venueAutoTopUp,
  venueProtections,
  venueSpotConditionals,
  venueAlgo,
};
subscriptions.push(await subscribeSelfFreeze(bus, freezeConsumers));
subscriptions.push(await subscribeSupportAccountFreeze(bus, freezeConsumers));
subscriptions.push(await subscribeStaffAccountFreeze(bus, freezeConsumers));
const venueMoneyJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'venue money job tick failed') });
builderFeeWiring.scheduleJobs(venueMoneyJobs);
if (venueCopy && userVenue && env.TRADE_BUILDER_FEE_COLLECT === 'on') {
  const venueFeeShareStore = new SqlVenueFeeShareStore(sql);
  const feeShareBuilder = parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS)?.address ?? '';
  venueMoneyJobs.every('copy.venue_fee_shares', env.TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS, async () => {
    const run = await runVenueFeeShares({
      law: copyFeeShareLaw,
      ledger,
      store: venueFeeShareStore,
      copyFills: () => venueCopy.copiedFills(),
      claims: claimReader(await userVenue.venue(), builderFeeWiring.unsupportedCapabilities),
      builder: feeShareBuilder,
    });
    if (run.status === 'waiting') app.log.warn({ job: 'copy.venue_fee_shares', reason: run.reason }, 'copy fee shares: nothing recorded');
    else if (run.budgetShort > 0 || run.claimNotBooked > 0)
      app.log.warn({ job: 'copy.venue_fee_shares', ...run }, 'copy fee shares: some wait for a booked claim or budget');
  });
}
const feedWatch = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'feed watch tick failed') });
feedWatch.every('feed-watch', FEED_WATCH_INTERVAL_MS, async () => {
  const r = await runFeedWatchTick(sql);
  if (r.drops > 0 || r.reconnects > 0) app.log.info({ ...r }, 'feed watch wrote journal rows');
});
const historyDatasets = new SqlHistoryDatasets(sql, {
  bookIntervalMs: env.TRADE_HISTORY_BOOK_INTERVAL_MS,
  source: 'venue',
});
const historyJobs = startHistoryJobs({
  history: historyDatasets,
  venue: userVenue
    ? {
        store: new SqlVenueHistory(sql, historyDatasets),
        source: {
          listed: () => userVenue.listedSpotSymbols(),
          trades: async (symbol, limit) => (await userVenue.marketTrades(symbol, limit)).value,
          book: async (symbol, depth) => (await userVenue.marketBook(symbol, depth)).value,
        },
      }
    : null,
  bookIntervalMs: env.TRADE_HISTORY_BOOK_INTERVAL_MS,
  buildIntervalMs: env.TRADE_HISTORY_JOBS_INTERVAL_MS,
  onError: (name, err) => app.log.error({ err, job: name }, 'history job tick failed'),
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
const copyMirrorJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'copy mirror sweep tick failed') });
if (parseCopyPlaceMirrorFlag(process.env.TRADE_COPY_PLACE_MIRROR)) {
  copyMirrorJobs.every('trade.copy_mirror_sweep', env.TRADE_COPY_MIRROR_SWEEP_INTERVAL_MS, async () => {
    const result = await copy.runMirrorSweep({
      onFollowFailed: (followId, err) => app.log.error({ err, followId }, 'copy mirror sweep — this follow is tried again next sweep'),
    });
    if (result.refused > 0) app.log.warn(result, 'copy mirror sweep — some leader fills were not copied (reasons on the mirror trail)');
  });
}
const ownAgentPlans = ownAgentsDoor?.plans;
const gridJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'grid tick failed') });
if (env.TRADE_ALGO_JOBS_ENABLED && venueGrid)
  gridJobs.every('trade.venue_grid_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => venueGrid.tickAll());
if (env.TRADE_ALGO_JOBS_ENABLED && recurringBuys)
  gridJobs.every('trade.recurring_buy_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => recurringBuys.tickAll());
if (env.TRADE_ALGO_JOBS_ENABLED && ownAgentPlans)
  gridJobs.every('trade.own_agent_plan_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => ownAgentPlans.tick());
app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async (_req, reply) => {
  try {
    await sql`SELECT 1 FROM trade.markets LIMIT 1`;
  } catch (err) {
    app.log.warn({ err }, 'not ready: the trade database did not answer');
    return reply.code(503).send({ ready: false, reason: 'the trade database did not answer' });
  }
  return { ready: true };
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
  history: historyDatasets,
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
registerGreeksWhatIfRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
});
registerDeltaHedgeRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  target: env.TRADE_DELTA_HEDGE_TARGET,
  range: env.TRADE_DELTA_HEDGE_RANGE,
  instrument: env.TRADE_DELTA_HEDGE_INSTRUMENT,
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
registerTierPassGrant(app, {
  sql,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
});
setInterval(() => {
  trade
    .settlePaperOptions(new Date())
    .catch((err: unknown) =>
      process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.paper_options.settle_failed', message: String(err) })}\n`),
    );
}, 60_000).unref();
setInterval(() => {
  endExpiredPasses(sql, new Date()).catch((err: unknown) =>
    process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.tier_passes.end_failed', message: String(err) })}\n`),
  );
}, 5_000).unref();
registerVipRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  store: new VipApplicationStore(sql, parseVipProofKey(env.TRADE_VIP_PROOF_KEY)),
  scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
});
registerDeveloperPortalRest(app, {
  hosts: parseDeveloperHosts(env.TRADE_DEVELOPER_HOSTS),
  dataTerms: parseDataTerms(env.TRADE_DEVELOPER_DATA_TERMS),
  regionalRule: parseRegionalRule(env.TRADE_DEVELOPER_REGIONAL_RULE),
  botPolicy: parseBotPolicy(env.TRADE_DEVELOPER_BOT_POLICY),
  streamHosts: parseDeveloperStreamHosts(env.TRADE_DEVELOPER_STREAM_HOSTS),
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
    'recurring-buy': ageRecurringBuy(sql),
    'daily-loss-limit': ageDailyLossLimit(sql),
    'cool-down': ageCoolDown(sql),
    'trade-limit': ageTradeLimit(sql),
    'profit-lock': ageProfitLock(sql),
  },
  installRawBody: false,
});
const copyLeaderFixturesStore = createCopyLeaderFixturesStore(sql);
registerCopyLeaderFixturesRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  store: copyLeaderFixturesStore,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  installRawBody: false,
});
registerOutcomesRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  catalogue: memoryOutcomeCatalogue([]),
});
registerPrivateRest(app, {
  userVenueSlippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
  userVenueSpreadLimitBps: env.TRADE_MARKET_SPREAD_LIMIT_BPS,
  apiKeyRotation: createApiKeyRotationClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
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
  copyExport: (principal, query) => copy.exportMirrorTrail(principal, query),
  recurring: recurringBuys,
  userVenue: userVenueRouter,
  agentAccounts,
  agentOrders,
  agentActivity,
  ownAgentTrading,
  ownAgentRebalance,
  venueProtections,
  venueSpotConditionals,
  venueAlgo,
  liveRuns,
  venueSellQuotes,
  venueConverts,
  venueStatements: userVenueRouter ? new VenueStatements(sql) : null,
  venueDeskUsers,
  venueMarginSamples: userVenueRouter ? venueMarginSamples : null,
  venueAdlAcks: userVenueRouter ? sqlVenueAdlAcks(sql) : null,
  venueBuilderFees: userVenueRouter ? builderFees.ofUser : null,
  statements: { ledger: ledgerPages, exports: new StatementExports(sql, ledgerPages) },
  stopTriggers: sqlStopTrigger(sql),
  ocoExits: (ids) => readOcoIntents(sql, ids),
  orderLinks: (ids) => readOrderLinks(sql, ids),
  orderHolds: (orders) => readOrderHolds(sql, orders),
  findClientOrder: (principal, input) => trade.findClientOrder(principal, input),
  placeOrder: (principal, input) => trade.placeOrder(principal, input),
  cancelOrder: (principal, orderId) => trade.cancelOrder(principal, orderId),
});
registerPaperOptionPreviewRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  refusals: (market, order) => trade.paperOrders.refusals(market, order),
  feeScheduleNow: () => feeScheduleAt(sql, feeSchedule, new Date()),
  feeDiscountBps: async (userId) => (await perks.perksOf(userId)).feeDiscountBps,
});
await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => edgeContext(req),
    onError: ({ path, type, error }) => logTrpcServerFault(app.log, { path, type, error }),
  } satisfies FastifyTRPCPluginOptions<TradeRouter>['trpcOptions'],
});
await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  {
    port: env.HTTP_PORT,
    copyMirrorJobs: copyMirrorJobs.list(),
    gridJobs: gridJobs.list(),
    venueMoneyJobs: venueMoneyJobs.list(),
    trpc: true,
  },
  'svc-trade ready',
);
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      venueMoneyJobs.stopAll();
      historyJobs.stop();
      feeTierJobs.stop();
      copyMirrorJobs.stopAll();
      feedWatch.stopAll();
      gridJobs.stopAll();
      await app.close();
      for (const subscription of subscriptions) await subscription.unsubscribe();
      await bus.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
