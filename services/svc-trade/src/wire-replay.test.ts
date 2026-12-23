import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { z } from 'zod';
import {
  createEdgeContext,
  createIdentityOperationDecisionClient,
  createStepUpCheck,
  encodePrincipal,
  procedureCallers,
  retainRawBody,
  serviceAuthHeadersForBody,
  signPrincipalHeader,
} from '@intafaced/contracts';
import { edgeTrustFromEnv } from '@intafaced/config';
import { isTestVenue, VenueRefusalError } from '@intafaced/venue-contracts';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { env } from './env.js';
import { TradingControls } from './controls/trading-controls.js';
import { TradeService } from './spot/trade-service.js';
import { registerPaperOptionPreviewRest } from './spot/paper-option-preview-rest.js';
import { readOcoIntents } from './spot/oco-intent.js';
import { readOrderLinks } from './spot/order-links.js';
import { readOrderHolds } from './spot/order-holds.js';
import { createMarketMaintenanceReader } from './market-maintenance-read.js';
import type { createRankPerksClient } from './spot/rank-perks.js';
import type { createLedgerClient } from './ledger-client.js';
import type { createLiveTierClient } from './signals/live-tier.js';
import { VenueStatements } from './venue/venue-statements.js';
import { StatementExports } from './statements/statement-export.js';
import { registerClosureCheck } from './closure/closure-check.js';
import { registerLeadCheck } from './copy/lead-api.js';
import { readSupportOrder, registerSupportOrderRead } from './support/order-read.js';
import { createTradeRouter } from './router.js';
import { LeadDesk, parseLeadMinVenueUsdc, parseLeadReapplyWait } from './copy/lead-applications.js';
import { parseLeadDailyBuyCap, parseLeadPairHolding } from './copy/lead-trading.js';
import { leadFollowing, leadVenueUsdc } from './copy/lead-conditions.js';
import { SignalDesk, parseSignalMaxAge, parseSignalWebhookDays } from './signals/signal-desk.js';
import { registerSignalIntake } from './signals/intake-rest.js';
import { PlatformPauseDesk } from './copy/platform-pauses.js';
import { bindTradingRestrictApprovals, currentTradingRestrictApprovals } from './admin/trading-restrict.js';
import { wireTradeOpsAdmin } from './admin/wire.js';
import { chartOwnerValuesPublicReader } from './admin/chart-owner-values.js';
import { chartFeedCandleGate, parseExportRowLimit, parseFallbackSources } from './admin/chart-feed-controls.js';
import { registerPublicRest } from './public-rest.js';
import { SqlHistoryDatasets } from './spot/history-datasets.js';
import { presentAccountFees, registerPrivateRest } from './private-rest.js';
import { sqlStopTrigger } from './spot/stop-trigger-door.js';
import { memoryOutcomeCatalogue, registerOutcomesRest } from './outcomes-rest.js';
import { registerGreeksWhatIfRest } from './greeks/what-if-rest.js';
import { registerDeltaHedgeRest } from './greeks/delta-hedge-rest.js';
import { registerQuantLiveDeployRest } from './quant/live-deploy-rest.js';
import { registerFeeTierRest } from './spot/fee-tier-rest.js';
import { registerTierPassGrant } from './spot/tier-pass-internal.js';
import { registerVipRest } from './spot/vip-rest.js';
import { installRouteInventory } from './route-inventory.js';
import { SqlPreparedActionStore } from './venue/prepared-action-store.js';
import { UserVenueDoorError } from './venue/user-venue-door.js';
import { wireUserVenue } from './venue/wire.js';
import { wireVenueAgents } from './venue/agents-wire.js';
import { SqlAgentConnectionStore } from './venue/agent-connection-store.js';
import { installAgentKeyConfinement, isConfinedAgentKey } from './venue/agent-key-confinement.js';
import { LiveRuns, parseLiveRunValues } from './quant/live-run/live-runs.js';
import { StrategyHaltDesk } from './quant/live-run/halts.js';
import { createQuantStrategySource } from './quant/live-run/ports.js';
import { SqlLiveRunStore } from './quant/live-run/sql-store.js';
import { VenueProtections } from './venue/protections.js';
import { SqlEngineProtectionStore } from './venue/protection-store.js';
import { VenueSpotConditionals } from './venue/spot-conditionals.js';
import { SqlSpotConditionalStore } from './venue/spot-conditional-store.js';
import { routingReport } from './venue/routing-report.js';
import { wireBuilderFees } from './builder-fee/wire.js';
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
import { createCopyLeaderFixturesStore } from './agents/copy-leader-fixtures-store.js';
import { registerCopyLeaderFixturesRoutes } from './agents/copy-leader-fixtures-routes.js';
import { parseCopyFeeShareLawJson, parseCopyJurisdictionLawJson } from './copy/fee-share-law.js';
import { parseCopyMetricDefinitionsJson } from './copy/leader-profile.js';
import { parseCopyMinTier } from './copy/follow-gate.js';
import { parseCopyMinInvestment, parseCopyOwnerDay } from './copy/follow-rules.js';
import { CopyService } from './copy/copy-service.js';
import { SqlCopyFollowStore } from './copy/follow-store.js';
import { SqlMirrorEventLog } from './copy/mirror-events.js';
import { sqlLeaderDirectory } from './copy/leader-directory.js';
import { sqlFollowResultMeta } from './copy/follow-result.js';
import { VenueCopy, SqlVenueFollowStore, sqlPlacedMirrors } from './copy/venue-copy.js';
import { SqlMarketLifecycleAuthority, SqlMarketLifecycleEvidenceStore } from './market-lifecycle.js';
import { registerMarketLifecycleRoutes } from './market-lifecycle-routes.js';
import { registerTestAgeDoor } from './test-age-door.js';
import { ageRecurringBuy } from './recurring/store.js';
import { ageCoolDown } from './venue/cool-down-store.js';
import { ageDailyLossLimit } from './venue/daily-loss-limit-store.js';
import { ageProfitLock } from './venue/profit-lock-store.js';
import { ageTradeLimit } from './venue/trade-limit-store.js';
import { logTrpcServerFault } from './trpc-error-log.js';
import { riskPass } from './controls/risk-pass.js';

const SAVED_ENV = vi.hoisted(() => {
  const saved = { ...process.env };
  const named = new Set([
    'AGENTS_URL',
    'APP_ENV',
    'CAMPAIGNS_URL',
    'DATABASE_POOL_MAX',
    'DATABASE_SSL',
    'DATABASE_URL',
    'EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS',
    'EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS',
    'EDGE_PRINCIPAL_PUBLIC_KEY',
    'EDGE_PRINCIPAL_SECRET',
    'HTTP_HOST',
    'HTTP_PORT',
    'IDENTITY_ADMISSION_SECRET',
    'IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL',
    'IDENTITY_URL',
    'INTERNAL_SERVICE_BODY_BIND',
    'INTERNAL_SERVICE_SECRET',
    'LAUNCH_DROP',
    'LEDGER_CUSTODY_LAYER',
    'LEDGER_URL',
    'LOG_LEVEL',
    'NATS_STREAM_PREFIX',
    'NATS_URL',
    'NOTIFY_URL',
    'OTEL_ENABLED',
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'QUANT_URL',
    'REDIS_URL',
    'S2S_AUTH_MODE',
    'S2S_KEYRING',
    'S2S_SIGNING_KEY',
    'S2S_SIGNING_KID',
    'SERVICE_NAME',
    'TEST_AGE_DOOR',
    'TEST_DATABASE_URL',
    'TOKEN_URL',
  ]);
  for (const name of Object.keys(process.env))
    if (named.has(name) || name.startsWith('TRADE_') || name.startsWith('INTAFACED_')) delete process.env[name];
  Object.assign(process.env, {
    APP_ENV: 'test',
    DATABASE_URL: 'postgres://wire-replay@127.0.0.1:1/never-dialled',
    DATABASE_POOL_MAX: '2',
    EDGE_PRINCIPAL_SECRET: 'a-trade-wire-replay-edge-secret-long-enough',
    INTERNAL_SERVICE_SECRET: 'a-trade-wire-replay-internal-secret-long-enough',
    LOG_LEVEL: 'fatal',
  });
  return saved;
});

const GOLDEN = new URL('./wire-replay.golden/', import.meta.url);
const RECORDED_STACK = '\\"stack\\":\\"<stack>\\",';
const goldenJson = (name: string) => new URL(`./wire-replay.golden/${name}.json`, import.meta.url);
const SHARD_BYTES = 350_000;
const SECRET = 'a-trade-wire-replay-edge-secret-long-enough';
const INTERNAL = 'a-trade-wire-replay-internal-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

function stub(name: string): never {
  const target = function () {};
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return stub(`${name}.${prop}`);
    },
    apply() {
      throw new Error(`replay stub: ${name}`);
    },
    construct() {
      throw new Error(`replay stub: new ${name}`);
    },
  }) as never;
}

async function serve(routes: Array<{ method: string; url: string; body: unknown }>) {
  const sql = stub('sql');
  const bus = stub('bus');
  const ledger: ReturnType<typeof createLedgerClient> = stub('ledger');
  const ledgerPages = stub('ledgerPages');
  bindTradingRestrictApprovals(stub('identityApprovals'));
  const tradingControls = new TradingControls(
    sql,
    stub('liveTradingOperator'),
    createIdentityOperationDecisionClient({
      s2s: undefined,
      owner: 'svc-trade',
      identityUrl: env.IDENTITY_URL,
      secret:
        env.IDENTITY_ADMISSION_SECRET !== env.INTERNAL_SERVICE_SECRET && env.IDENTITY_ADMISSION_SECRET !== env.EDGE_PRINCIPAL_SECRET
          ? env.IDENTITY_ADMISSION_SECRET
          : undefined,
    }),
  );
  const perks: ReturnType<typeof createRankPerksClient> = stub('rankPerks');
  const marketLifecycleStore = new SqlMarketLifecycleEvidenceStore(sql);
  const marketLifecycle = new SqlMarketLifecycleAuthority(sql, {
    spotEnabled: env.TRADE_SPOT_ENABLED,
    futuresEnabled: env.TRADE_FUTURES_ENABLED,
  });
  const feeSchedule = parseFeeScheduleJson(env.TRADE_FEE_SCHEDULE);
  assertMakerRebatesPayable(feeSchedule);
  const app = Fastify({ logger: false, maxParamLength: 5_000, genReqId: () => 'replay-request' });
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) {
      if (method === 'HEAD' || route.url.startsWith('/trpc')) continue;
      routes.push({ method, url: route.url, body: (route.schema as { body?: unknown } | undefined)?.body });
    }
  });
  installRouteInventory(app, { edgeSecret: env.EDGE_PRINCIPAL_SECRET, edgeTrust: edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });
  const agentConnectionStore = new SqlAgentConnectionStore(sql);
  installAgentKeyConfinement(app, {
    edgeSecret: env.EDGE_PRINCIPAL_SECRET,
    edgeTrust: edgeTrustFromEnv(env),
    serviceName: env.SERVICE_NAME,
    confined: (principal) => isConfinedAgentKey(agentConnectionStore, principal),
  });
  retainRawBody(app);
  registerClosureCheck(app, { sql, secret: env.INTERNAL_SERVICE_SECRET, s2s: undefined });
  registerSupportOrderRead(app, { read: (orderId) => readSupportOrder(sql, orderId), secret: env.INTERNAL_SERVICE_SECRET, s2s: undefined });
  const trade = new TradeService(sql, {
    accountAdmission: tradingControls,
    marketLifecycle,
    futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
    optionsSettlementAssetLaw: env.TRADE_OPTIONS_SETTLEMENT_ASSET_LAW,
    spotEnabled: env.TRADE_SPOT_ENABLED,
    futuresEnabled: env.TRADE_FUTURES_ENABLED,
    bus,
    feeSchedule,
  });
  const copyFeeShareLaw = parseCopyFeeShareLawJson(env.TRADE_COPY_FEE_SHARE_LAW);
  const copyJurisdictionLaw = parseCopyJurisdictionLawJson(env.TRADE_COPY_JURISDICTION_LAW);
  const copyMetricDefinitions = parseCopyMetricDefinitionsJson(env.TRADE_COPY_METRIC_DEFINITIONS);
  const copyMinTier = parseCopyMinTier(env.TRADE_COPY_MIN_TIER);
  const copyMinInvestment = parseCopyMinInvestment(env.TRADE_COPY_MIN_INVESTMENT);
  const copyOwnerDay = parseCopyOwnerDay(env.TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES);
  const copyStore = new SqlCopyFollowStore(sql);
  const leaderDirectory = sqlLeaderDirectory(sql, { now: () => new Date('2026-06-01T00:00:00.000Z'), feeShareLaw: copyFeeShareLaw });
  registerLeadCheck(app, { read: (userId) => leaderDirectory.leadListing(userId), secret: env.INTERNAL_SERVICE_SECRET, s2s: undefined });
  const stepUp = createStepUpCheck({ service: 'svc-trade', approvals: stub('identityStepUpApprovals') });
  const userVenueWiring = wireUserVenue({ app, sql, bus, stepUp, perks, outS2s: undefined, doorS2s: undefined });
  const { userVenueDoors, userVenue, userVenueRouter, userVenueStore, venueListings, venueDelistingNotices, venueSellQuotes } =
    userVenueWiring;
  const {
    agentAccountStore,
    agentAccountValues,
    agentAccounts,
    agentOrders,
    agentActivity,
    agentDesk,
    ownAgentTrading,
    ownAgentRebalance,
  } = wireVenueAgents({ sql, userVenue, stepUp, outS2s: undefined, agentConnectionStore });
  const protectionTier: ReturnType<typeof createLiveTierClient> = stub('protectionTier');
  const venueProtections = userVenue
    ? new VenueProtections({
        door: userVenue,
        entryExits: stub('entryExits'),
        store: new SqlEngineProtectionStore(sql),
        keySeed: env.TRADE_AGENT_KEY_SEED,
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        liveTier: (userId) => protectionTier.tierOf(userId),
        freeze: stub('identityFreeze'),
        now: () => new Date('2026-06-01T00:00:00.000Z'),
      })
    : null;
  const venueSpotConditionals = userVenue
    ? new VenueSpotConditionals({
        door: userVenue,
        store: new SqlSpotConditionalStore(sql),
        keySeed: env.TRADE_AGENT_KEY_SEED,
        liveTier: (userId) => protectionTier.tierOf(userId),
        freeze: stub('identityFreeze'),
        now: () => new Date('2026-06-01T00:00:00.000Z'),
      })
    : null;
  const quantHalts = new StrategyHaltDesk({
    sql,
    approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
    now: () => new Date('2026-06-01T00:00:00.000Z'),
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
        freeze: stub('identityFreeze'),
        liveTier: (userId) => (stub('liveRunTier') as ReturnType<typeof createLiveTierClient>).tierOf(userId),
        halts: quantHalts,
        now: () => new Date('2026-06-01T00:00:00.000Z'),
      })
    : null;
  const builderFeeWiring = wireBuilderFees({ sql, ledger, userVenue, userVenueDoors, log: app.log });
  const { builderFees } = builderFeeWiring;
  const platformPauses = new PlatformPauseDesk({
    sql,
    approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
    now: () => new Date('2026-06-01T00:00:00.000Z'),
    leaderUserIdByRef: (leaderRef) => leaderDirectory.resolveLeaderId(undefined, leaderRef).catch(() => null),
    marketIdBySymbol: async (symbol) => (await trade.marketBySymbol(symbol))?.id ?? null,
  });
  const readPlatformPauses = () => platformPauses.snapshot();
  trade.bindPlatformPauses(readPlatformPauses);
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
    feeSharePoster: ledger,
    ...(venueCopy ? { venueFollows: venueCopy } : {}),
    stepUp,
    platformPauses: readPlatformPauses,
    notices: stub('copyNotices'),
    accountAdmission: tradingControls,
    feeShareLaw: copyFeeShareLaw,
    jurisdictionLaw: copyJurisdictionLaw,
    metricDefinitions: copyMetricDefinitions,
    minTier: copyMinTier,
    minInvestment: copyMinInvestment,
    ownerDay: copyOwnerDay,
    store: copyStore,
    directory: leaderDirectory,
    sql,
    mirrorEvents: new SqlMirrorEventLog(sql),
  });
  const signalDesk = new SignalDesk({
    sql,
    now: () => new Date('2026-06-01T00:00:00.000Z'),
    venueMarkets: async () => (userVenue ? (await userVenue.markets()).value.map((m) => m.symbol) : null),
    liveTier: (userId) => (stub('signalLiveTier') as ReturnType<typeof createLiveTierClient>).tierOf(userId),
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
  const tradeOpsApprovals = currentTradingRestrictApprovals() ?? stub('identityApprovals');
  const leadDesk = new LeadDesk({
    sql,
    approvals: tradeOpsApprovals,
    directory: leaderDirectory,
    now: () => new Date('2026-06-01T00:00:00.000Z'),
    reapplyWaitSeconds: parseLeadReapplyWait(env.TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS),
    minVenueUsdc: parseLeadMinVenueUsdc(env.TRADE_COPY_LEAD_MIN_VENUE_USDC),
    following: (userId) => leadFollowing({ follows: copyStore, directory: leaderDirectory }, userId),
    venueUsdc: (userId) => leadVenueUsdc({ venue: userVenue ? () => userVenue.venue() : null, store: userVenueStore }, userId),
    missionMinUsdc: parseLeadMinVenueUsdc(env.TRADE_COPY_LEAD_MISSION_MIN_USDC),
    limits: {
      dailyBuyCap: parseLeadDailyBuyCap(env.TRADE_COPY_LEAD_DAILY_BUY_CAP),
      pairHolding: parseLeadPairHolding(env.TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS),
    },
    ownerDay: copyOwnerDay,
  });
  const router = createTradeRouter(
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
  );
  const edgeContext = createEdgeContext({
    secret: env.EDGE_PRINCIPAL_SECRET,
    ...edgeTrustFromEnv(env),
    serviceName: env.SERVICE_NAME,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    bodyBindMode: 'require',
  });
  app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
  app.get('/ready', async (_req, reply) => {
    try {
      await (sql as () => never)();
    } catch {
      return reply.code(503).send({ ready: false, reason: 'the trade database did not answer' });
    }
    return { ready: true };
  });
  const historyDatasets = new SqlHistoryDatasets(sql, { bookIntervalMs: env.TRADE_HISTORY_BOOK_INTERVAL_MS });
  registerPublicRest(app, {
    markets: (limit) => trade.markets(limit),
    marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
    history: historyDatasets,
    publishedFeeRates: async (markets) => {
      const schedule = await feeScheduleAt(sql, feeSchedule, new Date('2026-06-01T00:00:00.000Z'));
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
    onPairRulesReadError: () => undefined,
    futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
  });
  const edge = { edgeSecret: env.EDGE_PRINCIPAL_SECRET, edgeTrust: edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME };
  registerGreeksWhatIfRest(app, { ...edge });
  registerDeltaHedgeRest(app, {
    ...edge,
    target: env.TRADE_DELTA_HEDGE_TARGET,
    range: env.TRADE_DELTA_HEDGE_RANGE,
    instrument: env.TRADE_DELTA_HEDGE_INSTRUMENT,
  });
  registerQuantLiveDeployRest(app, { ...edge, pin: env.TRADE_QUANT_LIVE_DEPLOY_PIN });
  registerFeeTierRest(app, {
    ...edge,
    sql,
    scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
    bootSchedule: feeSchedule,
    snapshotsRunning: env.TRADE_FEE_TIER_JOBS_INTERVAL_MS !== null && env.TRADE_FEE_TIER_JOBS_INTERVAL_MS > 0,
  });
  registerTierPassGrant(app, {
    sql,
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: undefined,
    scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
  });
  registerVipRest(app, {
    ...edge,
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
    s2s: undefined,
    store: marketLifecycleStore,
    installRawBody: false,
  });
  registerTestAgeDoor(app, {
    open: testAgeDoorOpen(process.env),
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: undefined,
    subjects: {
      'recurring-buy': ageRecurringBuy(sql),
      'daily-loss-limit': ageDailyLossLimit(sql),
      'cool-down': ageCoolDown(sql),
      'trade-limit': ageTradeLimit(sql),
      'profit-lock': ageProfitLock(sql),
    },
    installRawBody: false,
  });
  registerCopyLeaderFixturesRoutes(app, {
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: undefined,
    store: createCopyLeaderFixturesStore(sql),
    bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
    installRawBody: false,
  });
  registerOutcomesRest(app, {
    ...edge,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: undefined,
    installRawBody: false,
    catalogue: memoryOutcomeCatalogue([]),
  });
  registerPrivateRest(app, {
    userVenueSlippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
    userVenueSpreadLimitBps: env.TRADE_MARKET_SPREAD_LIMIT_BPS,
    apiKeyRotation: stub('apiKeyRotation'),
    ...edge,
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
    feeScheduleNow: () => feeScheduleAt(sql, feeSchedule, new Date('2026-06-01T00:00:00.000Z')),
    feeTier: (userId, schedule) => feeTierAt(sql, schedule, userId, new Date('2026-06-01T00:00:00.000Z')),
    feeDiscountBps: async (userId) => (await perks.perksOf(userId)).feeDiscountBps,
    now: () => new Date('2026-06-01T00:00:00.000Z'),
    lifecycleForMarket: (market) => trade.marketLifecycleSnapshot(market),
    hasOpenOwnPositions: async () => (sql as () => never)(),
    userBalances: (userId) => ledger.balances('user', userId),
    subAccountBalances: (subAccountId) => ledger.balances('subaccount', subAccountId),
    copyExport: (principal, query) => copy.exportMirrorTrail(principal, query),
    userVenue: userVenueRouter,
    agentAccounts,
    agentOrders,
    agentActivity,
    ownAgentTrading,
    ownAgentRebalance,
    venueProtections,
    venueSpotConditionals,
    liveRuns,
    venueSellQuotes,
    venueStatements: userVenueRouter ? new VenueStatements(sql) : null,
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
      router,
      createContext: ({ req }: { req: unknown }) => edgeContext(req as never),
      onError: ({ path, type, error }: { path?: string; type: string; error: Error }) =>
        logTrpcServerFault(app.log, { path, type, error } as never),
    },
  });
  await app.ready();
  return { app, router };
}

function headers(caller: Caller): Record<string, string> {
  if (caller.scopes === null) return {};
  const principal = {
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: caller.scopes,
    tier: caller.tier,
    mfa: caller.mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region),
    'x-intafaced-region': caller.region,
  };
}

interface Caller {
  readonly scopes: readonly Scope[] | null;
  readonly tier: 'none' | 'basic' | 'full';
  readonly mfa: boolean;
  readonly region: string;
}

const CALLERS: ReadonlyArray<[string, Caller]> = [
  ['anon', { scopes: null, tier: 'none', mfa: false, region: 'DE' }],
  ['no-scope', { scopes: [], tier: 'basic', mfa: false, region: 'DE' }],
  ['trader', { scopes: ['trade:read', 'trade:write', 'copy:follow'], tier: 'full', mfa: true, region: 'DE' }],
  ['all', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'DE' }],
  ['all-US', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'US' }],
];

const SERVICES = [
  'svc-trade',
  'svc-ops',
  'svc-identity',
  'svc-campaigns',
  'svc-bank',
  'svc-token',
  'svc-support',
  'svc-market',
  'svc-agents',
  'svc-tax',
] as const;

type Json = { [k: string]: unknown };

const PATTERN_TRIES = [
  '1.50',
  '1',
  '1.5',
  'BTC',
  'BTC-USDC',
  'USDC',
  'DE',
  'placeholder',
  ID,
  '2026-01-01',
  '2026-01-01T00:00:00Z',
  'a-b',
  'A',
  '0x' + 'a'.repeat(40),
];

function sample(schema: unknown, depth = 0): unknown {
  if (acceptsAnyJson(schema)) return null;
  if (typeof schema !== 'object' || schema === null || depth > 8) return null;
  const s = schema as Json;
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum)) return s.enum[0];
  for (const k of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (Array.isArray(s[k])) {
      const options = (s[k] as Json[]).filter((o) => o.type !== 'null');
      if (k === 'allOf') return Object.assign({}, ...options.map((o) => sample(o, depth + 1)));
      return sample(options[0] ?? s[k][0], depth + 1);
    }
  }
  const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== 'null') : s.type;
  switch (type) {
    case 'object': {
      const props = (s.properties ?? {}) as Record<string, unknown>;
      const out: Json = {};
      for (const key of (s.required ?? []) as string[]) out[key] = sample(props[key], depth + 1);
      return out;
    }
    case 'array':
      return typeof s.minItems === 'number' && s.minItems > 0 ? Array.from({ length: s.minItems }, () => sample(s.items, depth + 1)) : [];
    case 'integer':
    case 'number':
      return typeof s.minimum === 'number' ? s.minimum : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 1;
    case 'boolean':
      return true;
    case 'string': {
      if (s.format === 'uuid') return ID;
      if (s.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (s.format === 'date') return '2026-01-01';
      if (s.format === 'email') return 'a@example.com';
      if (s.format === 'uri' || s.format === 'url') return 'https://example.com/';
      if (typeof s.pattern === 'string') {
        const re = new RegExp(s.pattern as string, 'u');
        return PATTERN_TRIES.find((t) => re.test(t)) ?? 'x';
      }
      const min = typeof s.minLength === 'number' ? s.minLength : 1;
      const max = typeof s.maxLength === 'number' ? s.maxLength : Infinity;
      return 'placeholder'.length <= max ? 'placeholder'.padEnd(min, 'x') : 'x'.repeat(Math.max(1, min));
    }
    default:
      return null;
  }
}

type Proc = { _def: { type: 'query' | 'mutation' | 'subscription'; inputs: unknown[] } };

function sampleInput(proc: Proc): unknown {
  const input = proc._def.inputs[0];
  if (input === undefined) return undefined;
  try {
    return sample(z.toJSONSchema(input as z.ZodType, { io: 'input', unrepresentable: 'any' }));
  } catch {
    return {};
  }
}

type Samples = { readonly sample: string; readonly 'sample-nulls': string };

function nulls(valid: unknown): unknown {
  return valid !== null && typeof valid === 'object' && !Array.isArray(valid)
    ? Object.fromEntries(Object.keys(valid).map((k) => [k, null]))
    : null;
}

function samplesOf(valid: unknown): Samples {
  return { sample: JSON.stringify(valid ?? null), 'sample-nulls': JSON.stringify(nulls(valid)) };
}

function inputs(samples: Samples): Array<[string, unknown]> {
  return [
    ['absent', undefined],
    ['null', null],
    ['wrong-type', 7],
    ['empty', {}],
    ['sample', JSON.parse(samples.sample)],
    ['sample-nulls', JSON.parse(samples['sample-nulls'])],
  ];
}

type Answer = { status: number; body: string };

interface Golden {
  readonly callers: unknown;
  readonly inputs: Record<string, Samples>;
  readonly answers: Record<string, Record<string, Answer>>;
}

function shardOf(call: string, depth: number): string {
  const rest = /^[A-Z]+ (\/.*)$/.exec(call);
  if (rest)
    return [
      'rest',
      ...rest[1]!
        .split('/')
        .filter((x) => x && !x.startsWith(':') && x !== '*')
        .slice(0, depth + 1),
    ]
      .join('-')
      .replace(/[^A-Za-z0-9._-]/g, '_');
  return call.split('.').slice(0, depth).join('.');
}

function shardText(calls: string[], g: Golden): string {
  const bodies: string[] = [];
  const index = new Map<string, number>();
  const rows = calls.map((call) => {
    // Each distinct answer once, as `<status> <body>`, with every request that must get it.
    const asked: Record<string, string> = {};
    for (const [k, a] of Object.entries(g.answers[call]!)) {
      if (!index.has(a.body)) index.set(a.body, bodies.push(a.body) - 1);
      const answer = `${a.status} ${index.get(a.body)}`;
      asked[answer] = asked[answer] === undefined ? k : `${asked[answer]} | ${k}`;
    }
    return `    ${JSON.stringify(call)}: ${JSON.stringify(asked)}`;
  });
  const inputs = calls.filter((c) => g.inputs[c]).map((c) => `    ${JSON.stringify(c)}: ${JSON.stringify(g.inputs[c])}`);
  return [
    '{',
    `  "inputs": {\n${inputs.join(',\n')}\n  },`,
    `  "bodies": [\n${bodies.map((b) => `    ${JSON.stringify(b)}`).join(',\n')}\n  ],`,
    `  "answers": {\n${rows.join(',\n')}\n  }`,
    '}',
    '',
  ].join('\n');
}

async function writeGolden(g: Golden) {
  const prettier = await import('prettier');
  const format = async (name: string, text: string) => {
    const file = goldenJson(name).pathname;
    return prettier.format(text, { ...(await prettier.resolveConfig(file)), filepath: file });
  };
  const files = new Map<string, string>();
  const place = async (calls: string[], depth: number) => {
    const groups = new Map<string, string[]>();
    for (const c of calls) groups.set(shardOf(c, depth), [...(groups.get(shardOf(c, depth)) ?? []), c]);
    for (const [name, group] of groups) {
      const text = await format(name, shardText(group, g));
      if (Buffer.byteLength(text) <= SHARD_BYTES) files.set(name, text);
      else if (depth < 6 && new Set(group.map((c) => shardOf(c, depth + 1))).size > 1) await place(group, depth + 1);
      else throw new Error(`shard ${name} is ${Buffer.byteLength(text)} bytes, over ${SHARD_BYTES}`);
    }
  };
  await place(Object.keys(g.answers), 1);
  rmSync(GOLDEN, { recursive: true, force: true });
  mkdirSync(GOLDEN);
  writeFileSync(goldenJson('callers'), await format('callers', JSON.stringify(g.callers)));
  for (const [name, text] of files) writeFileSync(goldenJson(name), text);
}

function readGolden(): Golden {
  const g: Golden = {
    callers: JSON.parse(readFileSync(new URL('./wire-replay.golden/callers.json', import.meta.url), 'utf8').replaceAll(RECORDED_STACK, '')),
    inputs: {},
    answers: {},
  };
  for (const file of readdirSync(GOLDEN).filter((f) => f !== 'callers.json')) {
    const shard = JSON.parse(readFileSync(goldenJson(file.replace(/\.json$/, '')), 'utf8').replaceAll(RECORDED_STACK, '')) as {
      inputs: Record<string, Samples>;
      bodies: string[];
      answers: Record<string, Record<string, string | [number, number]>>;
    };
    Object.assign(g.inputs, shard.inputs);
    for (const [call, answers] of Object.entries(shard.answers))
      for (const [key, value] of Object.entries(answers)) {
        // Both shapes: `<status> <body>` with every request that must get it, or one request with its `[status, body]`.
        const [status, i] = typeof value === 'string' ? (key.split(' ').map(Number) as [number, number]) : value;
        for (const k of typeof value === 'string' ? value.split(' | ') : [key])
          (g.answers[call] ??= {})[k] = { status, body: shard.bodies[i]! };
      }
  }
  return g;
}

async function send(
  app: Awaited<ReturnType<typeof serve>>['app'],
  method: string,
  url: string,
  payload: string | undefined,
  h: Record<string, string>,
) {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: payload === undefined ? h : { ...h, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
  return {
    status: res.statusCode,
    body: res.body
      .replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, (id) => (id === USER || id === ID ? id : '<uuid>'))
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (t) =>
        t.startsWith('2026-01-01T00:00:00') || t.startsWith('2099') ? t : '<time>',
      )
      .replace(/"(asOf|asOfMs|serverTime|now|at|observedAt|generatedAt)":\d{12,}/g, '"$1":"<ms>"'),
  };
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const routes: Array<{ method: string; url: string; body: unknown }> = [];
  const { app, router } = await serve(routes);
  const anyRouter: AnyRouter = router;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Golden['answers'] = {};
  const samples: Golden['inputs'] = {};
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      samples[path] = recorded?.[path] ?? samplesOf(sampleInput(proc));
      const query = proc._def.type === 'query';
      for (const [inputName, input] of inputs(samples[path])) {
        const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
        const payload = query ? undefined : input === undefined ? '' : JSON.stringify(input);
        for (const [callerName, caller] of CALLERS)
          (answers[path] ??= {})[`${inputName} ${callerName}`] = await send(app, query ? 'GET' : 'POST', url, payload, headers(caller));
        for (const service of SERVICES)
          (answers[path] ??= {})[`${inputName} ${service}`] = await send(
            app,
            query ? 'GET' : 'POST',
            url,
            payload,
            serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''),
          );
      }
    }
    for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
      const name = `${route.method} ${route.url}`;
      const url = route.url.replace(/:[A-Za-z_]+/g, ID).replace(/\*$/, 'any');
      const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
      if (takesBody) samples[name] = recorded?.[name] ?? samplesOf(route.body === undefined ? {} : sample(route.body));
      const bodies: Array<[string, unknown]> = takesBody ? inputs(samples[name]!) : [['absent', undefined]];
      for (const [inputName, input] of bodies) {
        const payload = takesBody ? (input === undefined ? '' : JSON.stringify(input)) : undefined;
        for (const [callerName, caller] of CALLERS)
          (answers[name] ??= {})[`${inputName} ${callerName}`] = await send(app, route.method, url, payload, headers(caller));
        for (const service of SERVICES)
          (answers[name] ??= {})[`${inputName} ${service}`] = await send(
            app,
            route.method,
            url,
            payload,
            serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''),
          );
      }
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(router as never), inputs: samples, answers };
}

describe('the wire replay: svc-trade answers every trade call as recorded', () => {
  beforeEach(() => {
    delete process.env.TRADE_FUTURES_ENABLED;
  });
  afterAll(() => {
    for (const name of Object.keys(process.env)) if (!(name in SAVED_ENV)) delete process.env[name];
    Object.assign(process.env, SAVED_ENV);
  });

  it('every request in the matrix gets the recorded status and body, byte for byte', async () => {
    const write = process.env.WIRE_REPLAY_WRITE === '1';
    const now = await replay(write ? null : readGolden().inputs);
    if (write) await writeGolden(now);
    const golden = readGolden();
    expect(now.callers).toEqual(golden.callers);
    expect(now.inputs).toEqual(golden.inputs);
    const flat = (g: Golden) =>
      Object.fromEntries(Object.entries(g.answers).flatMap(([call, a]) => Object.entries(a).map(([k, v]) => [`${call} ${k}`, v])));
    const was = flat(golden);
    const is = flat(now);
    expect(Object.keys(is).sort()).toEqual(Object.keys(was).sort());
    const diffs = Object.entries(was)
      .filter(([key, a]) => is[key]?.status !== a.status || is[key]?.body !== a.body)
      .map(([key, a]) => `${key}: ${a.status} ${a.body.slice(0, 160)} != ${is[key]?.status} ${is[key]?.body.slice(0, 160)}`);
    expect(diffs).toEqual([]);
  }, 600_000);
});

function acceptsAnyJson(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return false;
  const options = (schema as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(options)) return false;
  const kinds = new Set(options.map((o: unknown) => (typeof o === 'object' && o !== null ? (o as { type?: unknown }).type : undefined)));
  return ['string', 'number', 'boolean', 'null', 'array', 'object'].every((k) => kinds.has(k));
}
