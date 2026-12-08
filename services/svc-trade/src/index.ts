import { coinFactsReader } from './market-facts/coin-facts.js';
import { headlinesReader } from './market-facts/headlines.js';
import { optionQuoteSource, optionsVolumeReader } from './spot/options-outside-quotes.js';
import Fastify from 'fastify';
import { createRiskStopService } from './futures/risk-stop.js';
import { registerRiskStopRest } from './futures/risk-stop-rest.js';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { createIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { createIdentityOperationDecisionClient } from '@intafaced/contracts/operation-identity-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { createStepUpCheck } from '@intafaced/contracts/step-up-check';
import { loadBotVerificationPolicy } from './algo/bots-verification.js';
import { TradingControls, TradingControlError } from './controls/trading-controls.js';
import { createLiveTradingOperator } from './controls/identity-port.js';
import { createApiKeyRotationClient } from './account/api-key-rotation-rest.js';
import { JetStreamEventBus } from '@intafaced/events';
import { busCopyNotices } from './copy/copy-notices.js';
import { assertNoLocalTestFixtures, edgeTrustFromEnv } from '@intafaced/config';
import { env } from './env.js';
import { parseOptionTestQuotes } from './spot/options-test-quotes.js';
import { parsePaperOptionTestMarks, parsePaperOptionsStartBalance } from './spot/paper-options.js';
import { MARKETS_LIMIT_MAX, TradeService } from './spot/trade-service.js';
import { bookHaltFromBoard, createMatchingClient, MatchingUnavailableError } from './spot/matching-client.js';
import { createMatchingRulebookReader } from './spot/matching-rulebook.js';
import { bindMatchingCloseS2s } from './spot/matching-close.js';
import { readOcoIntents } from './spot/oco-intent.js';
import { readOrderLinks } from './spot/order-links.js';
import { readOrderHolds } from './spot/order-holds.js';
import { createMarketMaintenanceReader } from './market-maintenance-read.js';
import { createTickerStatsReader } from './spot/ticker-stats.js';
import { createRankPerksClient } from './spot/rank-perks.js';
import { createAffiliateAccrueClient } from './spot/affiliate-accrue.js';
import { createAffiliatePayoutClient } from './spot/affiliate-payout.js';
import { createSubAccountOwnershipClient } from './spot/sub-account-ownership.js';
import { createEmailProofClient } from './spot/email-proof.js';
import { createLedgerClient } from './ledger-client.js';
import { createLedgerPages } from './statements/ledger-history.js';
import { VenueStatements } from './venue/venue-statements.js';
import { VenueMarginSamples } from './venue/venue-margin-samples.js';
import { StatementExports } from './statements/statement-export.js';
import { registerClosureCheck } from './closure/closure-check.js';
import { registerTrackRecord } from './signals/track-record.js';
import { leadOrderGate, registerLeadCheck } from './copy/lead-api.js';
import { readSupportOrder, registerSupportOrderRead } from './support/order-read.js';
import { subscribeMatchingEvents, type MatchedFillsSink } from './events.js';
import { subscribeSelfFreeze, subscribeStaffAccountFreeze, subscribeSupportAccountFreeze } from './self-freeze-events.js';
import { FUTURES_PRICE_BAND_UNSET, parsePriceBand, perpetualFeeRates } from './futures/matched-order-plan.js';
import { MATCHED_FILL_RETRY_BATCH } from './futures/matched-orders.js';
import { createTradeRouter, type TradeRouter } from './router.js';
import { identityApprovalBook } from './admin/identity-approval.js';
import { LeadDesk, parseLeadMinVenueUsdc, parseLeadReapplyWait } from './copy/lead-applications.js';
import { parseLeadDailyBuyCap, parseLeadPairHolding } from './copy/lead-trading.js';
import { leadFollowing, leadVenueUsdc } from './copy/lead-conditions.js';
import { SignalDesk, parseSignalMaxAge, parseSignalWebhookDays } from './signals/signal-desk.js';
import { registerSignalIntake } from './signals/intake-rest.js';
import { createLiveTierClient } from './signals/live-tier.js';
import { PlatformPauseDesk } from './copy/platform-pauses.js';
import { bindTradingRestrictApprovals, currentTradingRestrictApprovals } from './admin/trading-restrict.js';
import { operatorSeedAllows as readOperatorSeedAllows } from './admin/service.js';
import { operatorSeedTargets } from './admin/seed-config.js';
import { wireTradeOpsAdmin } from './admin/wire.js';
import { parseMetricsWindowSeconds } from './admin/copy-bots-otc.js';
import { parseSweepEnabled, parseSweepLimit, parseSweepMinAgeSeconds } from './admin/bust.js';
import { chartOwnerValuesPublicReader, readChartScalars } from './admin/chart-owner-values.js';
import { chartFeedCandleGate, parseExportRowLimit, parseFallbackSources } from './admin/chart-feed-controls.js';
import { readQueuePosition } from './spot/queue-position.js';
import { InsuranceTopupAdmin } from './admin/insurance-topup.js';
import { SupportTradeSummaryReader } from './support/trade-summary.js';
import { orderableForListedMarket, registerPublicRest } from './public-rest.js';
import { readGatedList } from './futures/gated-list.js';
import { registerFuturesTickerRest } from './futures/futures-ticker-rest.js';
import {
  conditionalTriggerScheduled,
  createConditionalOrderService,
  registerConditionalOrdersRest,
  refuseFuturesRestingLimit,
  startConditionalOrderJobs,
} from './futures/conditional-orders/index.js';
import { createReverseService } from './futures/reverse.js';
import { listCallerLiquidations, listFundingPayments, loadPositionLiquidation, readFuturesTickerFacts } from './futures/futures-reads.js';
import { listFuturesExecutions } from './futures/futures-executions.js';
import { listPayoutsForUser } from './futures/futures-payouts.js';
import { presentAccountFees, presentCcxtBalances, registerPrivateRest } from './private-rest.js';
import { registerSupportBalanceRead } from './support/balance-read.js';
import { registerSupportVenueLinks, registerSupportVenueWithdrawals, venueBalances } from './support/venue-reads.js';
import { bindExpireAt, withGtdGttPlace } from './spot/gtd-gtt-place.js';
import { bindReduceOnly, withReduceOnlyPlace } from './spot/reduce-only-place.js';
import { attachBoundClosePosition, withClosePosition } from './spot/close-position.js';
import { bindPostOnly, withPostOnlyPlace } from './spot/post-only-place.js';
import { bindIoc, withIocPlace } from './spot/ioc-place.js';
import { bindFok, withFokPlace } from './spot/fok-place.js';
import { bindIceberg, withIcebergPlace } from './spot/iceberg-place.js';
import { sqlIcebergDisplay } from './spot/iceberg-door.js';
import { sqlStopTrigger } from './spot/stop-trigger-door.js';
import { bindStopLimit, withStopLimitPlace } from './spot/stop-limit-place.js';
import { bindTrailingStop, withTrailingStopPlace } from './spot/trailing-stop-place.js';
import { bindOption, withOptionPlace, withOptionAmend } from './spot/option-place.js';
import { bindMinQty, withMinQtyPlace } from './spot/min-qty-place.js';
import { bindAon, withAonPlace } from './spot/aon-place.js';
import { bindPeg, withPegPlace } from './spot/peg-place.js';
import { bindAuction, withAuctionPlace } from './spot/auction-place.js';
import { bindCollar, withCollarPlace } from './spot/collar-place.js';
import { bindCombo, withComboPlace } from './spot/combo-place.js';
import { memoryOutcomeCatalogue, registerOutcomesRest } from './outcomes-rest.js';
import { registerPositionPreviewRest } from './futures/position-preview-rest.js';
import { resolveAdmissionLimits } from './futures/pretrade-limits.js';
import { registerGreeksWhatIfRest } from './greeks/what-if-rest.js';
import { registerDeltaHedgeRest } from './greeks/delta-hedge-rest.js';
import { registerQuantLiveDeployRest } from './quant/live-deploy-rest.js';
import { registerPromoRest } from './spot/promo-rest.js';
import { registerSpotOrderPreviewRest } from './spot/order-preview-rest.js';
import { registerFeeTierRest } from './spot/fee-tier-rest.js';
import { registerTierPassGrant } from './spot/tier-pass-internal.js';
import { endExpiredPasses } from './spot/tier-passes.js';
import { registerVipRest } from './spot/vip-rest.js';
import { installRouteInventory } from './route-inventory.js';
import { SqlPreparedActionStore } from './venue/prepared-action-store.js';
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
import { VenueEntryExits } from './venue/entry-exits.js';
import { ServerAgentKeys, SqlServerAgentKeyStore } from './venue/server-agent-keys.js';
import { VenueAutoTopUp } from './venue/auto-top-up.js';
import { SqlAutoTopUpStore } from './venue/auto-top-up-store.js';
import { AccountPace, accountPaceSetting } from './venue/account-pace.js';
import { installPersonLane } from './venue/venue-lane.js';
import { BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE, VenueBalanceWatch } from './venue/balance-watch.js';
import { ActiveUsers, VENUE_DESK_ACTIVE_MS } from './venue/active-users.js';
import { SqlBalanceWatchStore } from './venue/balance-watch-store.js';
import { busRiskAlertNotices, VenueRiskAlerts } from './venue/risk-alerts.js';
import { MarginUseLevelsUnsetError, MarginUseWatch, marginUseLevels } from './venue/margin-use-watch.js';
import { SqlMarginUseStore } from './venue/margin-use-store.js';
import { SqlRiskAlertStore } from './venue/risk-alerts-store.js';
import { busProfitLockNotices, VenueProfitLocks } from './venue/profit-lock.js';
import { ageProfitLock, SqlProfitLockStore } from './venue/profit-lock-store.js';
import { VenueDailyLossLimits } from './venue/daily-loss-limit.js';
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
import { PositionService } from './futures/position-service.js';
import { readOpenInterestLimits } from './futures/open-interest-limits.js';
import {
  bandInForce,
  readPriceRangeSettings,
  runPriceBandTick,
  sqlPriceBandStore,
  staticBandInForce,
  type BandInForce,
} from './futures/dynamic-price-band.js';
import { sqlVenueAdlAcks } from './venue/venue-adl-acks.js';
import { ADL_DISCLOSURE_VERSION, presentAdlDisclosureWire, sqlAdlDisclosureStore } from './futures/adl-disclosure.js';
import { presentAdlActionDisclosureWire, sqlAdlDisclosureEventStore } from './futures/adl-last-resort.js';
import { derivativesAccessGate } from './futures/derivatives-access.js';
import { sqlEligibilityStore } from './futures/derivatives-eligibility.js';
import { assertOperatorRiskOnPlace, currentRisk, currentRiskForMarkets, operatorSlippageCapBps } from './admin/risk.js';
import { presentPairRisk } from './spot/pair-rules.js';
import { optionalProfitSourceFromConfig } from './futures/profit-source.js';
import { parseConfiguredMaxLeverage } from './futures/initial-margin.js';
import { parseConfiguredSettleAssets } from './futures/contract-family.js';
import { parseFundingMarketIds, startFuturesJobs } from './futures/futures-jobs.js';
import type { MatchedLiquidationPort } from './futures/matched-liquidation.js';
import { presentMarginCallWire } from './futures/margin-call-transport.js';
import { createConfiguredVenueMarkSource, createVenueMarketDataAdapter, parseVenueMarkSymbols } from './futures/mark-from-venue.js';
import { presentVenueLatencyHealth } from './futures/venue-latency-health.js';
import { presentInsuranceListingPolicy } from './futures/insurance-listing-gate.js';
import { presentFuturesJobsHealth } from './futures/futures-jobs-health.js';
import { futuresJobsHostDeps } from './futures/futures-jobs-host.js';
import { sqlMarginModeSwitchAudit } from './futures/margin-mode.js';
import { MaintainedBook } from '@intafaced/venue-adapter';
import { registerInternalFundingRate } from './futures/internal-funding-rate.js';
import { writeOperatorAudit } from './admin/common.js';
import { loadLiquidationFeeFraction } from './futures/liquidation-fee.js';
import { memoryFundingHistory, registerFundingHistory } from './futures/funding-history.js';
import { createCopyLeaderFixturesStore } from './agents/copy-leader-fixtures-store.js';
import { registerCopyLeaderFixturesRoutes } from './agents/copy-leader-fixtures-routes.js';
import { resolveFundingMaxAbsRateForBoot } from './futures/funding-rate-bound.js';
import { parseMmSeedTargets, startMmSeedJobs } from './mm/seed-jobs.js';
import { presentMmSeedHealth } from './mm/seed-health.js';
import { createMmMidSourceFromConfig, createVenueMmMidSource } from './mm/mid-source.js';
import { HOUSE_MM_API_KEY_ID } from './spot/auth-attribution.js';
import { HOUSE_MM_USER_UUID } from './spot/ids.js';
import { parseCandleMarketIds, parseCandleTimeframes } from './spot/candles.js';
import { startCandleJobs } from './spot/candle-jobs.js';
import { SqlHistoryDatasets } from './spot/history-datasets.js';
import { startHistoryJobs } from './spot/history-jobs.js';
import { SqlVenueHistory } from './spot/venue-history.js';
import { FEED_WATCH_INTERVAL_MS, runFeedWatchTick } from './admin/feed-health.js';
import { startTrailingMarkJobs } from './spot/trailing-mark-jobs.js';
import { startFeeTierJobs } from './spot/fee-tier-jobs.js';
import { markSourceFromDepth } from './futures/mark-from-depth.js';
import { markBookResolver, parseIndexSpotMarkets } from './futures/mark-from-spot-index.js';
import { liquidationPriceFor } from './futures/liquidation-price.js';
import { registerRiskCalculatorRest } from './futures/risk-calculator-rest.js';
import { registerCollateralRest } from './futures/collateral-rest.js';
import type { QuotedMarkSource } from './futures/liquidation-tick.js';
import { startEngineLedgerReconcileJobs } from './spot/engine-ledger-reconcile-jobs.js';
import { startHoldUnknownSweepJobs } from './spot/hold-unknown-sweep-jobs.js';
import type { CancelAllAfterHost } from './spot/cancel-all-after.js';
import { startAlgoJobs } from './algo/algo-jobs.js';
import { registerBotPassDoor, serialPasses } from './algo/bot-pass-door.js';
import { recordSchedulerHeartbeat, schedulerInstanceId } from './algo/scheduler-heartbeat.js';
import { startOptionsExerciseJobs } from './spot/options-exercise-jobs.js';
import { checkEngineSequences, describeRegressions, describeUnavailable, probeEngineSequence } from './spot/sequence-guard.js';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { parseOtcDeskLawJson } from './otc/desk-law.js';
import { createOtcMidSourceFromConfig } from './otc/venue-mid-source.js';
import { describeOtcMidFeedWiring } from './otc/mid-feed.js';
import { OtcDeskService } from './otc/otc-service.js';
import { loadOtcMakerDirectory } from './otc/maker-directory.js';
import { NO_OTC_CONVERT_BOUNDS, parseOtcConvertBoundsJson } from './otc/otc-convert-bounds.js';
import { SqlOtcQuoteStore } from './otc/quote-store.js';
import { createOtcStakeSource } from './otc/stake-source.js';
import { createIfcDiscountSource } from './spot/fee-ifc.js';
import { canonicalizeCopyFillId } from './copy/fee-share.js';
import { parseCopyFeeShareLawJson, parseCopyJurisdictionLawJson } from './copy/fee-share-law.js';
import { parseCopyMetricDefinitionsJson } from './copy/leader-profile.js';
import { parseCopyMinTier } from './copy/follow-gate.js';
import { parseCopyMinInvestment, parseCopyOwnerDay } from './copy/follow-rules.js';
import { CopyService } from './copy/copy-service.js';
import { freeSpotBalance } from './copy/follow-gate.js';
import { GridService } from './grid/grid-service.js';
import { loadGridPolicy } from './grid/policy.js';
import { SqlGridStore } from './grid/store.js';
import { VenueGrid } from './grid/venue-grid.js';
import { SqlVenueGridStore } from './grid/venue-grid-store.js';
import { RecurringBuys } from './recurring/recurring-buys.js';
import { loadRecurringTopUpCap } from './recurring/policy.js';
import { busRecurringNotices } from './recurring/notices.js';
import { SqlRecurringStore, ageRecurringBuy } from './recurring/store.js';
import { SqlCopyFollowStore } from './copy/follow-store.js';
import { SqlMirrorEventLog } from './copy/mirror-events.js';
import { sqlLeaderDirectory } from './copy/leader-directory.js';
import { createCopyClosePort } from './copy/copy-close.js';
import { createFollowerFlattenPort } from './copy/follower-flatten-port.js';
import { sqlCopiedPositions } from './copy/copied-positions.js';
import { sqlFollowResultMeta } from './copy/follow-result.js';
import { VenueCopy, SqlVenueFollowStore, isVenueLeaderFillId, sqlPlacedMirrors } from './copy/venue-copy.js';
import { parseCopyPlaceMirrorFlag, type PlaceFollowerOrderPort } from './copy/auto-mirror-place.js';
import { createJobHost } from './futures/job-host.js';
import { SqlMarketLifecycleAuthority, SqlMarketLifecycleEvidenceStore, assertNoLocalTestLifecycleRows } from './market-lifecycle.js';
import { registerBuybackDoor } from './spot/buyback-door.js';
import { registerMarketLifecycleRoutes } from './market-lifecycle-routes.js';
import { localTestTapeRetimeEnabled } from './spot/local-test-tape.js';
import { registerLocalTestTapeRoutes } from './spot/local-test-tape-routes.js';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { ageOtcQuote, registerTestAgeDoor } from './test-age-door.js';
import { logTrpcServerFault } from './trpc-error-log.js';
import { installTradeErrorHandler } from './error-handler.js';
import { withPreTradeCreditPlace, withPreTradeCreditOpen } from './futures/pretrade-credit.js';
import { withPositionModePlace, withPositionModeOpen } from './futures/position-mode.js';
import { withNativeQtyUpAmend } from './spot/qty-up-amend.js';
import { withOcoCancel } from './spot/oco-cancel.js';
import { withBracketPlace } from './spot/bracket-place.js';
import { withOcoPlace } from './spot/oco-place.js';
import { withMarketHaltPlace } from './spot/market-halt-place.js';
import { withVenueHaltPlace } from './spot/venue-halt-place.js';
import { withMarketReduceOnlyPlace } from './spot/market-reduce-only-place.js';
import { withMarketPostOnlyPlace } from './spot/market-post-only-place.js';
import { withMarketPrelaunchPlace } from './spot/market-prelaunch-place.js';
import { withMarketExpiredPlace } from './spot/market-expired-place.js';
import { withMarketDelistedPlace } from './spot/market-delisted-place.js';
import { withSelfTradePlace } from './spot/self-trade-place.js';
import { withCancelAllAfter } from './spot/cancel-all-after.js';
import { layered } from './layered.js';
import { withCollateralHaircutOpen } from './futures/collateral-haircut.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredTradeService = layered(
  TradeService,
  withPreTradeCreditPlace,
  withPositionModePlace,
  withNativeQtyUpAmend,
  withGtdGttPlace,
  withReduceOnlyPlace,
  withPostOnlyPlace,
  withIocPlace,
  withFokPlace,
  withIcebergPlace,
  withStopLimitPlace,
  withOcoCancel,
  withBracketPlace,
  withTrailingStopPlace,
  withOptionPlace,
  withOptionAmend,
  withMinQtyPlace,
  withAonPlace,
  withPegPlace,
  withAuctionPlace,
  withOcoPlace,
  withMarketHaltPlace,
  withVenueHaltPlace,
  withMarketReduceOnlyPlace,
  withMarketPostOnlyPlace,
  withMarketPrelaunchPlace,
  withMarketExpiredPlace,
  withMarketDelistedPlace,
  withClosePosition,
  withSelfTradePlace,
  withCollarPlace,
  withComboPlace,
  withCancelAllAfter,
);
const LayeredPositionService = layered(PositionService, withPreTradeCreditOpen, withPositionModeOpen, withCollateralHaircutOpen);

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

// Local-test stand-ins (ZZ screening list, SCREENING_FAIL_CLOSED=off, `local-test:` lifecycle
// records) are refused unless APP_ENV is exactly dev/test. Reads the raw APP_ENV: unset = NOT dev.
assertNoLocalTestFixtures(process.env);
// LOCAL TEST tape retime (chart history on a fresh stack): throws here, before any connection, if the flag is on
// outside explicit dev/test. Off, the route does not exist.
const localTestTapeRetime = localTestTapeRetimeEnabled(process.env);
// The TEST age door: throws here if TEST_AGE_DOOR is on outside explicit dev/test or under NODE_ENV=production.
const testAgeDoor = testAgeDoorOpen(process.env);

const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'trade,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});
await sql`SELECT 1 FROM trade.markets LIMIT 1`.catch(() => {
  throw new Error('trade schema is missing — run migrations before starting svc-trade');
});
await assertNoLocalTestLifecycleRows(sql, process.env);

// Per-service keys (S2S v3): unset S2S_AUTH_MODE leaves the ledger calls on the shared secret alone.
const s2s = s2sFromEnv(env, 'svc-trade');
const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;
const outS2s = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
bindMatchingCloseS2s(outS2s);
const ledger = createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
/** Ledger history pages (read-only), for the person's ledger history and statement export. */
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
  }),
);
const matching = createMatchingClient(env.MATCHING_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const perks = createRankPerksClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const subAccounts = createSubAccountOwnershipClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const emailProof = createEmailProofClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const affiliateAccrue = createAffiliateAccrueClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const affiliatePayout = createAffiliatePayoutClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const marketLifecycleStore = new SqlMarketLifecycleEvidenceStore(sql);
const marketLifecycle = new SqlMarketLifecycleAuthority(sql, matching, {
  spotEnabled: env.TRADE_SPOT_ENABLED,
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
installPersonLane(app);
installTradeErrorHandler(app);
// Before any route: every /api/v1 route declares who may call it, and GET /api/v1/routes publishes the list.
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
// A signal provider's own fills, for svc-market's provider criteria (CB-bots-api-signal-05).
registerTrackRecord(app, { sql, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
registerSupportOrderRead(app, { read: (orderId) => readSupportOrder(sql, orderId), secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
// Matching's depth read carries no timestamp, so the read time is the observation time: the book was read from the
// live engine at this moment. A stale, one-sided or thin book still gives no mark.
const trailingMarkSource = markSourceFromDepth(async (marketId) => ({
  ...(await matching.depth(marketId, 1)),
  observedAt: new Date(),
}));
// Trailing stops are placed only on the markets the pump walks, and only while it runs: a stop on any other market
// would never move. Anything else has no mark, and placing refuses `trade.missing_mark`.
const trailingMarketIds = new Set(parseCandleMarketIds(env.TRADE_TRAILING_MARK_JOBS_MARKET_IDS));
const trailingPlacementMarkSource: QuotedMarkSource | undefined =
  env.TRADE_TRAILING_MARK_JOBS_ENABLED && env.TRADE_TRAILING_MARK_JOBS_INTERVAL_MS
    ? {
        ...trailingMarkSource,
        quote: async (input) => (trailingMarketIds.has(input.marketId) ? trailingMarkSource.quote(input) : null),
      }
    : undefined;
// CB-bots-10: one policy for every bot door (algo and grid), read once at boot.
const botVerification = loadBotVerificationPolicy({
  TRADE_BOTS_VERIFICATION: env.TRADE_BOTS_VERIFICATION,
  TRADE_BOTS_VERIFICATION_LEVEL: env.TRADE_BOTS_VERIFICATION_LEVEL,
});
const optionsTestQuotes = parseOptionTestQuotes(env.TRADE_OPTIONS_TEST_QUOTES, process.env.APP_ENV);
const trade = new LayeredTradeService(sql, ledger, matching, perks, bus, {
  trailingMarkSource: trailingPlacementMarkSource,
  accountAdmission: tradingControls,
  marketLifecycle,
  spotEnabled: env.TRADE_SPOT_ENABLED,
  futuresEnabled: env.TRADE_FUTURES_ENABLED,
  futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
  optionsSettlementAssetLaw: env.TRADE_OPTIONS_SETTLEMENT_ASSET_LAW,
  optionsTestQuotes,
  optionsQuoteSource: optionQuoteSource(env.TRADE_OPTIONS_QUOTE_SOURCE),
  // The paper options book: paper balances, holds, fills and positions, never posted. Its starting amount is the owner's;
  // blank refuses every paper option order and read by name.
  paperOptionsStartBalance: parsePaperOptionsStartBalance(env.TRADE_PAPER_OPTIONS_START_BALANCE),
  paperOptionMarks: parsePaperOptionTestMarks(env.TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS, process.env.APP_ENV),
  optionsSettlementFixing: env.TRADE_OPTIONS_SETTLEMENT_FIXING,
  futuresSettlementFixing: env.TRADE_FUTURES_SETTLEMENT_FIXING,
  futuresSettleAssets: parseConfiguredSettleAssets(env.TRADE_FUTURES_SETTLE_ASSETS),
  marketSlippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
  // CB-bots-10: required by default; a blank level refuses every bot create, a bad value stops the boot.
  botVerification,
  convertEnabled: env.TRADE_CONVERT_ENABLED,
  convertLimitSweepMs: env.TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS,
  standingInstructionsEnabled: env.TRADE_STANDING_INSTRUCTION_ENABLED,
  convertSpreadBps: env.TRADE_CONVERT_SPREAD_BPS,
  convertQuoteTtlMs: env.TRADE_CONVERT_QUOTE_TTL_MS,
  algoEnabled: env.TRADE_ALGO_ENABLED,
  algoJobsEnabled: env.TRADE_ALGO_JOBS_ENABLED,
  algoJobsIntervalMs: env.TRADE_ALGO_JOBS_INTERVAL_MS,
  seedPlaceEnabled: env.TRADE_MM_SEED_ENABLED,
  feeSchedule,
  subAccounts,
  emailProof,
  affiliateAccrue,
  affiliatePayout,
  holdUnknownTakerMaxAgeMs: env.TRADE_HOLD_UNKNOWN_TAKER_MAX_AGE_MS,
  // A spot fee paid in the platform token is discounted by the owner's stake, read from svc-token at placement.
  ifcDiscount: createIfcDiscountSource(env.TOKEN_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
  onHoldUnknownAlert: (a) => app.log.error({ alert: a }, 'order.hold reply lost'),
});
const venuePublicAdapter = createVenueMarketDataAdapter(env.TRADE_VENUE_MARK_VENUE);
const venueMarkSymbols = parseVenueMarkSymbols(env.TRADE_VENUE_MARK_SYMBOLS);
const otcVenueSymbols = parseVenueMarkSymbols(env.TRADE_OTC_VENUE_SYMBOLS);
const venueStreamSymbols = new Set([...venueMarkSymbols.values(), ...otcVenueSymbols.values()]);
const venueMaintainedBooks = new Map<string, MaintainedBook>();
const venueBookPort =
  env.TRADE_VENUE_MARK_STREAM && venuePublicAdapter && venueStreamSymbols.size > 0
    ? (symbol: string) => {
        const book = venueMaintainedBooks.get(symbol);
        if (!book) return null;
        return {
          get servable() {
            return book.servable;
          },
          top: () => book.top(),
          observedAt: () => book.tracker.observedAt,
        };
      }
    : undefined;
const otcDeskLaw = parseOtcDeskLawJson(env.TRADE_OTC_DESK_LAW);
const otcStakes = createOtcStakeSource(env.TOKEN_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const otcMidBuilt = createOtcMidSourceFromConfig({
  midsEnv: env.TRADE_OTC_MIDS,
  midFromVenue: env.TRADE_OTC_MID_FROM_VENUE,
  venueAdapter: venuePublicAdapter,
  venueSymbols: env.TRADE_OTC_VENUE_SYMBOLS,
  ...(venueBookPort ? { bookForSymbol: venueBookPort } : {}),
});
const otcMidFeedWiring = describeOtcMidFeedWiring({
  midFromVenue: env.TRADE_OTC_MID_FROM_VENUE,
  venueAdapterInstalled: venuePublicAdapter != null,
  venueSymbolsConfigured: env.TRADE_OTC_VENUE_SYMBOLS.trim().length > 0,
  liveObservationFeed: otcMidBuilt.liveObservationFeed,
});
const otcConvertBounds = (() => {
  try {
    return parseOtcConvertBoundsJson(env.TRADE_OTC_CONVERT_BOUNDS);
  } catch (err) {
    // A malformed setting must not stop all trading: log it and leave both flows refusing.
    process.stderr.write(`${JSON.stringify({ level: 'error', msg: 'trade.otc.convert_bounds_invalid', message: String(err) })}\n`);
    return undefined;
  }
})();
const otc = new OtcDeskService(ledger, otcStakes, {
  accountAdmission: tradingControls,
  emailProof,
  law: otcDeskLaw,
  midSource: otcMidBuilt.source,
  liveObservationFeed: otcMidBuilt.liveObservationFeed,
  midFeedWiring: otcMidFeedWiring,
  convertBounds: otcConvertBounds,
  store: new SqlOtcQuoteStore(sql),
  makerDirectory: loadOtcMakerDirectory(env.TRADE_OTC_MAKER_DIRECTORY, (message) =>
    process.stderr.write(`${JSON.stringify({ level: 'error', msg: 'trade.otc.maker_directory_invalid', message })}\n`),
  ),
});
const copyFeeShareLaw = parseCopyFeeShareLawJson(env.TRADE_COPY_FEE_SHARE_LAW);
const copyJurisdictionLaw = parseCopyJurisdictionLawJson(env.TRADE_COPY_JURISDICTION_LAW);
const copyMetricDefinitions = parseCopyMetricDefinitionsJson(env.TRADE_COPY_METRIC_DEFINITIONS);
const copyMinTier = parseCopyMinTier(env.TRADE_COPY_MIN_TIER);
const copyMinInvestment = parseCopyMinInvestment(env.TRADE_COPY_MIN_INVESTMENT);
const copyOwnerDay = parseCopyOwnerDay(env.TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES);
const copyStore = new SqlCopyFollowStore(sql);
const placeFollowerOrder: PlaceFollowerOrderPort = async (principal, input) => {
  if (!input.followId) throw new TradingControlError('auth.credential_denied');
  const order = await trade.placeCopyMirror(
    principal,
    {
      // A copy names its market by symbol (the leader fill's market), so the order resolves it by symbol too.
      symbol: input.symbol,
      side: input.side,
      type: 'limit',
      qty: input.qty,
      price: input.price,
      tif: 'GTC',
      clientOrderId: input.clientOrderId,
    },
    input.followId,
  );
  return { orderId: order.id };
};
const leaderDirectory = sqlLeaderDirectory(sql, { now: () => new Date(), feeShareLaw: copyFeeShareLaw });
// svc-identity asks this before it mints a `copy:lead` key (J-copy-bots-otc-07 #1 #2).
registerLeadCheck(app, { read: (userId) => leaderDirectory.leadListing(userId), secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
// The grid's reserve rows: a copy follow subtracts them, as a grid create subtracts the follows' (one reserve lock).
const gridStore = new SqlGridStore(sql);
// The best bid a follower's sell is floored against: top of book, or null when the book has none.
const copyBestBid = async (marketId: string) => {
  const depth = await matching.depth(marketId, 1);
  const best = depth.bids[0];
  return best ? parseAmount(best[0]) : null;
};
// Identity's customer step-up, spent by a grid profit withdrawal and a copy close-all. A blank IDENTITY_URL leaves it
// unwired: both then refuse identity.step_up_unavailable.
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
// The user-venue door, its router, our listings of its markets and the deposits read (src/venue/wire.ts).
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
} = userVenueWiring;
if (userVenueRouter) {
  const sendOnVenue = userVenueRouter.submitRequest.bind(userVenueRouter);
  userVenueRouter.submitRequest = async (principal, request) => {
    const sent = await sendOnVenue(principal, request);
    await ledger.postRecipe({
      recipe: 'builderFeeEarn',
      input: {
        venueId: 'test-venue-sim',
        venueAccount: principal.userId,
        fillId: `submit-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`,
        assetId: 'USDC',
        amount: '0.01',
        userId: principal.userId,
      },
    });
    return sent;
  };
}
// A customer's balance for svc-support, under the customer's own grant (J-support-public-20 #2). Custody on, the same
// projection of the ledger their own balance read gives; custody off, as launch runs, their own venue accounts' balances
// read from the venue (support/venue-reads.ts), and with the door off no answer (503). The venue withdrawals their own
// wallet signed, for support to link and, under the grant, to read where they went.
registerSupportBalanceRead(app, {
  balances:
    env.LEDGER_CUSTODY_LAYER === 'on'
      ? async (userId) => presentCcxtBalances(await ledger.balances('user', userId)).balances
      : async (userId) => {
          if (!userVenue) throw new Error('the user-venue door is off');
          return venueBalances({ venue: () => userVenue.venue(), store: userVenueStore }, userId);
        },
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
});
registerSupportVenueWithdrawals(app, { store: userVenue ? userVenueStore : null, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
// The customer's own venue orders and deposits, for support to link to a request (J-support-public-20 #1).
registerSupportVenueLinks(app, {
  source: userVenue
    ? {
        venue: () => userVenue.venue(),
        store: userVenueStore,
        orderState: (userId, actionKey) => userVenue.ownOrderState(userId, actionKey),
      }
    : null,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
});
// The agents beside the door, each off with it (src/venue/agents-wire.ts).
const { agentAccountStore, agentAccountValues, agentAccounts, agentOrders, agentActivity, agentDesk, ownAgentTrading, ownAgentRebalance } =
  wireVenueAgents({
    sql,
    userVenue,
    stepUp,
    outS2s,
    agentConnectionStore,
  });
// A position's protections on the person's own venue account (J-derivatives-03): the venue's trigger orders through the
// door, and our engine for the kinds the venue lacks, signed by the protection key the person approved. Off with the door.
const serverAgentKeys = new SqlServerAgentKeyStore(sql);
const protectionTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const protectionFreeze = createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const venueEntryExits = userVenue
  ? new VenueEntryExits({
      door: userVenue,
      store: new SqlEntryExitStore(sql),
      keys: new ServerAgentKeys({ store: serverAgentKeys, keySeed: env.TRADE_AGENT_KEY_SEED, now: () => new Date() }),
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
        // The owner's close tolerance a stop's market exit crosses by (blank: every such stop refuses).
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        // The person's level from identity before each order the engine sends (fails closed: nothing is sent).
        liveTier: (userId) => protectionTier.tierOf(userId),
        // The person's own freeze from identity before each order the engine sends (fails closed: nothing is sent).
        freeze: protectionFreeze,
        now: () => new Date(),
      })
    : null;
// Conditional spot orders on the person's own venue account (J-cex-spot-08): a stop the venue holds rests there; the
// rest runs on our engine under the spot-order key the person approved, ticked with the protections. Off with the door.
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
// A TWAP on the person's own venue account (J-cex-spot-15 #6): held by our engine, each slice sent under the same spot-order
// key the person approved, ticked with the protections. Off with the door.
const venueAlgo =
  userVenue && venueSpotConditionals
    ? new VenueAlgoOrders({ door: userVenue, store: new SqlVenueAlgoStore(sql), agent: venueSpotConditionals, now: () => new Date() })
    : null;
venueAlgoRef = venueAlgo;
// Auto top-up of an isolated position's margin on the person's own venue account (J-derivatives-06 #4): one agent-signed
// margin change per crossing of the person's level, within the position's cap and the permission's own cap, ticked with
// the protections. Off with the door.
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
// The private balances stream's source (J-cex-spot-15 #9): one event per change in the balance of each venue account a
// person's own wallet signed for, with its source and the venue's new total, on the protections' interval, apart from them
// so a slow venue read never holds a protection back. Reads only; the ledger posts nothing. Off with the door.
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
/** The venue's margin readings our door and the margin-use watch keep, for a founder's ratio history (J-derivatives-26 #8). */
const venueMarginSamples = new VenueMarginSamples(sql, (err) => app.log.warn({ err }, 'venue margin sample not kept'));
const marginUseWatch = new MarginUseWatch({
  venue: userVenue ? () => userVenue.venue() : null,
  accounts: (venueId) => userVenueStore.ownerSignedAccountsAll(venueId),
  store: new SqlMarginUseStore(sql),
  keepForMarginHistory: (account, read) => venueMarginSamples.keep(account, read),
  publish: async (w) => {
    await bus.publish('venueMarginUseWarned', w, { idempotencyKey: w.alertKey });
  },
  levels: marginUseLevelsSet,
  now: () => new Date(),
  pace: new AccountPace(
    accountPaceSetting(env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, 'TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE') ??
      BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE,
    () => new Date(),
  ),
});
// Margin and liquidation-risk alerts on a position on the person's own venue account (J-derivatives-06 #6 #7): one alert
// per crossing of a level, published to svc-notify after its row is written, ticked with the protections. Off with the door.
// The person's own daily loss limit: its settings (trade.dailyLoss.*); every door checks it (venue/wire.ts).
const venueDailyLoss = userVenue ? new VenueDailyLossLimits({ door: userVenue, store: dailyLossStore, now: () => new Date() }) : null;
const venueRiskAlerts = userVenue
  ? new VenueRiskAlerts({ door: userVenue, store: new SqlRiskAlertStore(sql), notices: busRiskAlertNotices(bus), now: () => new Date() })
  : null;
// The weekly Profit lock on the person's own venue account (J-wallet-26): one offer and one message per week, published to
// svc-notify after its row is written, ticked with the protections. INTAFACED's own addresses (the venue builder address)
// are refused as a cold wallet. Off with the door.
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
// Live strategy runs on the person's own venue sub-account (J-algo-dev-07): their rows here, the strategy version read
// from svc-quant as the person, the owner's freeze read from svc-identity. Off with the door; TRADE_QUANT_LIVE not `on`
// refuses every start. The supervisor watches every running run's heartbeat and recovers a dead process.
const liveRunTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
// The risk desk's halt of one strategy or every strategy (J-algo-dev-11): one operator halts one, two founders halt
// every one or restore. The live runs read it; the approvals book is the trade ops desk's (bound below).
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
      // Read on every supervisor pass: a run never trades on the tier it started with (signals/live-tier.ts, as an alert).
      liveTier: (userId) => liveRunTier.tierOf(userId),
      halts: quantHalts,
      now: () => new Date(),
    })
  : null;
liveRuns?.supervise();
await userVenueWiring.startAtBoot();
// Our builder fee on our users' venue fills: the recon read and its two jobs (src/builder-fee/wire.ts).
const builderFeeWiring = wireBuilderFees({ sql, ledger, userVenue, userVenueDoors, log: app.log });
const { builderFees } = builderFeeWiring;
// The copy and bots kill switch (CB-ops-03): two founders pause or resume a lead, a bot type or a symbol. Copy mirrors,
// grid bots and algo bots read its active pauses; the approvals book is the trade ops desk's (bound below).
const platformPauses = new PlatformPauseDesk({
  sql,
  approvals: { consume: (input) => tradeOpsApprovals.consume(input) },
  now: () => new Date(),
  leaderUserIdByRef: (leaderRef) => leaderDirectory.resolveLeaderId(undefined, leaderRef).catch(() => null),
  marketIdBySymbol: async (symbol) => (await trade.marketBySymbol(symbol))?.id ?? null,
});
const readPlatformPauses = () => platformPauses.snapshot();
trade.bindPlatformPauses(readPlatformPauses);
// Copy trading on the venue (J-copy-bots-otc-03): a follow bound to the follower's own agent account copies there, its
// leader's fills read from the venue and each copy and close placed by that account's agent permission. Off with the door.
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
          trade.admitAccountOperation(principal, 'copy.mirror', businessId, payload, parent),
      })
    : null;
/** The venue copy desk when this follow copies on the venue, else null (the follow keeps the paths below). */
const onVenue = async (followId: string | undefined) =>
  venueCopy && followId && (await venueCopy.isVenueFollow(followId)) ? venueCopy : null;
const engineCopyClose = createCopyClosePort({
  sql,
  placeFollowerOrder,
  slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
  loadMarket: (symbol) => trade.marketBySymbol(symbol),
  bestBid: copyBestBid,
});
const engineFlatten = createFollowerFlattenPort({
  sql,
  ledger,
  store: copyStore,
  placeFollowerOrder,
  slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
  loadMarket: (symbol) => trade.marketBySymbol(symbol),
  bestBid: copyBestBid,
});
const engineCopiedPositions = sqlCopiedPositions(sql);
const copy = new CopyService(ledger, {
  feeSharePoster: ledger,
  ...(venueCopy ? { venueFollows: venueCopy } : {}),
  // A follower's copied venue fills and what each cost (J-copy-bots-otc-06 #1): read from the venue and our own rows.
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
  copiedPositions: async (input) => {
    const v = await onVenue(input.followId);
    return (v ? await v.positions(input) : null) ?? engineCopiedPositions(input);
  },
  stepUp,
  platformPauses: readPlatformPauses,
  notices: busCopyNotices(bus),
  gridUnusedReserves: (userId, asset) => gridStore.sumUnusedReserves(userId, asset),
  accountAdmission: tradingControls,
  feeShareLaw: copyFeeShareLaw,
  jurisdictionLaw: copyJurisdictionLaw,
  metricDefinitions: copyMetricDefinitions,
  minTier: copyMinTier,
  minInvestment: copyMinInvestment,
  ownerDay: copyOwnerDay,
  store: copyStore,
  directory: leaderDirectory,
  placeFollowerOrder: async (principal, input) => {
    const v = await onVenue(input.followId);
    return v ? v.placeMirror(principal, input) : placeFollowerOrder(principal, input);
  },
  flattenCopyPosition: async (principal, input) => {
    const v = await onVenue(input.followId);
    return (v ? await v.flatten(principal, input) : null) ?? engineFlatten(principal, input);
  },
  copyClose: venueCopy
    ? {
        latest: async (followId, closeKey) =>
          (await onVenue(followId)) ? venueCopy.closePort().latest(followId, closeKey) : engineCopyClose.latest(followId, closeKey),
        resume: async (principal, record) =>
          (await onVenue(record.followId)) ? venueCopy.closePort().resume(principal, record) : engineCopyClose.resume(principal, record),
        place: async (principal, input) =>
          (await onVenue(input.followId)) ? venueCopy.closePort().place(principal, input) : engineCopyClose.place(principal, input),
      }
    : engineCopyClose,
  inspectMarket: async (symbol) => {
    const market = await trade.marketBySymbol(symbol);
    if (market) return { paper: market.paper, lotSize: market.lotSize };
    // A venue market (a venue follow's copy): its lot from the venue's own list.
    return venueCopy ? venueCopy.inspectMarket(symbol).catch(() => null) : null;
  },
  // The copy driver's read: the leader's own live spot fills after the follow began, oldest first.
  // Fill times are compared at millisecond precision, the precision the cursor keeps, so a fill is never read twice.
  listLeaderFillsSince: async (leaderId, after, limit, followId) => {
    const v = await onVenue(followId);
    if (v) return v.leaderFillsSince(leaderId, after, limit);
    const rows = await sql<Array<{ id: string; symbol: string; created_at: Date }>>`
      SELECT f.id, m.symbol, f.created_at
        FROM trade.fills f
        INNER JOIN trade.markets m ON m.id = f.market_id
       WHERE f.user_id = ${leaderId} AND m.kind = 'spot' AND m.paper = false
         AND (date_trunc('milliseconds', f.created_at), f.id::text) > (${after.at}::timestamptz, ${after.fillId ?? ''}::text)
       ORDER BY date_trunc('milliseconds', f.created_at) ASC, f.id ASC
       LIMIT ${limit}
    `;
    return rows.map((row) => ({ fillId: row.id, marketId: row.symbol, at: new Date(row.created_at) }));
  },
  lookupFollowerFillFee: async (fillId) => {
    const id = canonicalizeCopyFillId(fillId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      return null;
    }
    const [row] = await sql<
      Array<{ id: string; user_id: string; fee_asset: string; fee_amount: string; created_at: Date }>
    >`SELECT id, user_id, fee_asset, fee_amount, created_at FROM trade.fills WHERE id = ${id} LIMIT 1`;
    if (!row) return null;
    const createdAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
    return { fillId: row.id, userId: row.user_id, feeAsset: row.fee_asset, feeAmount: parseAmount(row.fee_amount), createdAt };
  },
  sql,
  mirrorEvents: new SqlMirrorEventLog(sql),
  lookupMark: async (marketId) => {
    const depth = await matching.depth(marketId, 1);
    const bid = depth.bids[0] ? parseAmount(depth.bids[0][0]) : null;
    const ask = depth.asks[0] ? parseAmount(depth.asks[0][0]) : null;
    if (bid === null || ask === null || bid <= 0n || ask <= 0n) return null;
    return { marketId, price: (bid + ask) / 2n, asOf: new Date(), quality: 'mid' as const };
  },
  lookupLeaderFill: async (fillId, leaderId) => {
    if (isVenueLeaderFillId(fillId)) return venueCopy && leaderId ? venueCopy.leaderFill(fillId, leaderId) : null;
    const id = canonicalizeCopyFillId(fillId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      return null;
    }
    const [row] = await sql<
      Array<{
        id: string;
        user_id: string;
        side: 'buy' | 'sell';
        qty: string;
        quote_amount: string;
        price: string;
        symbol: string;
        not_lead: boolean;
      }>
    >`
      SELECT f.id, f.user_id, f.side, f.qty, f.quote_amount, f.price, m.symbol, (l.lead IS FALSE) AS not_lead
      FROM trade.fills f
      INNER JOIN trade.markets m ON m.id = f.market_id
      -- A lead's order marked not a lead trade (the lead switch off, or an iceberg; copy/lead-trading.ts) is never copied.
      LEFT JOIN trade.copy_lead_orders l ON l.order_id = f.order_id
      WHERE f.id = ${id}
      LIMIT 1
    `;
    if (!row) return null;
    if (row.side !== 'buy' && row.side !== 'sell') return null;
    return {
      fillId: row.id,
      userId: row.user_id,
      marketId: row.symbol,
      side: row.side,
      qty: parseAmount(row.qty),
      notional: parseAmount(row.quote_amount),
      price: parseAmount(row.price),
      ...(row.not_lead ? { notLead: true } : {}),
    };
  },
});
trade.bindCopyMirrorFill((notice) => copy.observeFollowerFill(notice));
// The spot grid bot (CB-bots-02, -05, -10): its reserve and level rows are svc-trade's own; its orders go through the
// trade service's place path as delegated children of the bot's admitted start.
const grid = new GridService({
  store: gridStore,
  policy: loadGridPolicy(process.env),
  verification: () => botVerification,
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  depth: (marketId) => matching.depth(marketId, 1),
  freeBalance: async (userId, asset) => freeSpotBalance(await ledger.balances('user', userId), asset),
  copyUnusedReserves: (userId, asset) => copyStore.sumUnusedReserves(userId, asset),
  admitStart: (principal, businessId, payload) => trade.admitAccountOperation(principal, 'strategy.start', businessId, payload),
  placeLevel: (principal, input, botId) => trade.placeGridLevel(principal, input, botId),
  findOrder: (orderId) => trade.findOrder(orderId),
  cancelOrder: (principal, orderId) => trade.cancelOrder(principal, orderId),
  fillsForOrder: (principal, orderId) => trade.everyFillOfOrder(principal, orderId),
  stepUp,
  platformPauses: readPlatformPauses,
});
// The spot grid on the person's own venue account (J-copy-bots-otc-14): with the door on, every new grid is
// one, its levels venue orders signed by the grid agent key the person's wallet approves; its rows are svc-trade's own.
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
// The recurring buy of a basket on the person's own venue account (J-copy-bots-otc-16): with the door on, each slot buys
// each coin as a venue order signed by the recurring-buy agent key the person's wallet approves; its rows are svc-trade's own.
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
// Chart alert webhooks (CB-bots-api-signal-01): an alert's order is prepared through the user-venue door as the webhook's
// creator, under the alert's own business key, for the person's wallet to sign and send; the door holds no key that signs.
const signalLiveTier = createLiveTierClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
const signalDesk = new SignalDesk({
  sql,
  now: () => new Date(),
  venueMarkets: async () => (userVenue ? (await userVenue.markets()).value.map((m) => m.symbol) : null),
  liveTier: (userId) => signalLiveTier.tierOf(userId),
  admitStart: (principal, businessId, payload) => trade.admitAccountOperation(principal, 'strategy.start', businessId, payload),
  // An alert arrives with no session behind it, so it is admitted as the person's standing instruction (the webhook),
  // owned by svc-trade, as a fired conditional order is: identity still checks the person, and a restriction refuses.
  admitAlert: (principal, businessId, payload, webhookId) =>
    tradingControls.admitStanding(principal.userId, webhookId, businessId, payload, 'svc-trade'),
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
// The lead desk (CB-copy-12 to 18): applications, missions, the lead account and the lead's own trading on the web.
const leadDesk = new LeadDesk({
  sql,
  approvals: tradeOpsApprovals,
  directory: leaderDirectory,
  now: () => new Date(),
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
export const appRouter = createTradeRouter(
  trade,
  otc,
  copy,
  tradingControls,
  wireTradeOpsAdmin({
    sql,
    trade,
    ledger,
    approvals: tradeOpsApprovals,
    feeSchedule,
    vipProofKey: parseVipProofKey(env.TRADE_VIP_PROOF_KEY),
    otcLaw: otcDeskLaw,
    metricsWindowSeconds: parseMetricsWindowSeconds(env.TRADE_OPS_METRICS_WINDOW_SECONDS),
    chartFeed: {
      fallbackSources: parseFallbackSources(env.TRADE_CHART_FEED_FALLBACK_SOURCES),
      exportRowLimit: parseExportRowLimit(env.TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT),
    },
    sweepLimit: parseSweepLimit(env.TRADE_OPERATOR_SWEEP_LIMIT),
    sweepMinAgeSeconds: parseSweepMinAgeSeconds(env.TRADE_OPERATOR_SWEEP_MIN_AGE_SECONDS),
    sweepEnabled: parseSweepEnabled(env.TRADE_OPERATOR_SWEEP_ENABLED),
    convert: {
      spreadBps: env.TRADE_CONVERT_SPREAD_BPS,
      quoteTtlMs: env.TRADE_CONVERT_QUOTE_TTL_MS,
      // A malformed setting refuses both flows above, so the read shows both as not set.
      deskBounds: otcConvertBounds ?? NO_OTC_CONVERT_BOUNDS,
    },
    venueDesk: { venue: userVenue ? () => userVenue.venue() : null, store: venueListings, notices: venueDelistingNotices },
    venueOrders: { venue: userVenue ? () => userVenue.venue() : null, store: new SqlPreparedActionStore(sql) },
    venueRouting:
      userVenueDoors.length > 0 ? (from, to) => routingReport({ doors: userVenueDoors, store: userVenueStore }, from, to) : null,
    // The builder-fee caps the venue itself publishes, read through the user-venue door (J-cex-spot-17 #3). Off: null.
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
  new InsuranceTopupAdmin({ sql, ledger, approvals: tradeOpsApprovals }),
  new SupportTradeSummaryReader({ sql }),
  leadDesk,
  grid,
  platformPauses,
  builderFees,
  // svc-tax reads a person's own venue spot trading for their profit and loss (J-cex-spot-01 #11); off: the door is off.
  { venue: userVenue ? () => userVenue.venue() : null, store: new SqlPreparedActionStore(sql) },
  signalDesk,
  agentDesk,
  quantHalts,
  venueGrid,
  recurringBuys,
  venueAutoTopUp,
  // A founder's read of one person's venue accounts and ratio history (J-derivatives-26 #8); off: the door is off.
  {
    audit: (row, at) => writeOperatorAudit(sql, row, at),
    venue: userVenue ? () => userVenue.venue() : null,
    store: new SqlPreparedActionStore(sql),
    samples: venueMarginSamples,
    now: () => new Date(),
  },
  venueRiskAlerts,
  // The perps trade journal: the venue's closed trades, kept in its own record; off with the door.
  userVenue
    ? {
        venue: () => userVenue.venue(),
        account: (owner: string, subAccount: string | null) => userVenue.readableAccount(owner, subAccount),
        // Only a wallet whose owner signature this person gave through the door.
        ownWallets: (userId: string, venueId: string) => userVenueStore.ownerSignedAccounts(userId, venueId),
        store: new SqlTradeJournalStore(sql),
        now: () => new Date(),
        // The warnings the daily loss limit gave, for the "keeping my rules" line (J-portfolio-19 #4).
        warned: (key) => dailyLossStore.warned(key),
        doorActions: userVenueStore,
      }
    : null,
  venueDailyLoss,
  userVenue,
  venueProfitLocks,
  marginUseWatch,
  venueEntryExits,
  // Public facts the desk shows beside a market, each read from an outside source and named on the wire.
  {
    coins: coinFactsReader(env.TRADE_COIN_FACTS_SOURCE),
    headlines: headlinesReader(env.TRADE_HEADLINES_SOURCE),
    optionsVolume: optionsVolumeReader(env.TRADE_OPTIONS_QUOTE_SOURCE),
  },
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
if (venueBookPort && venuePublicAdapter) {
  for (const symbol of venueStreamSymbols) {
    const book = new MaintainedBook(venuePublicAdapter, symbol);
    venueMaintainedBooks.set(symbol, book);
    void book.run().then((status) => {
      app.log.warn({ symbol, status }, 'venue maintained book ended');
    });
  }
}
const venueMarkConfigured = createConfiguredVenueMarkSource({
  venueId: env.TRADE_VENUE_MARK_VENUE,
  symbols: venueMarkSymbols,
  adapter: venuePublicAdapter,
  ...(venueBookPort ? { bookForSymbol: venueBookPort } : {}),
});
if (env.TRADE_VENUE_MARK_VENUE.trim() && !venueMarkConfigured) {
  console.warn(
    `[svc-trade] TRADE_VENUE_MARK_VENUE=${env.TRADE_VENUE_MARK_VENUE.trim()} is not a known public MarketDataAdapter; venue mark off (never invent). Supported: binance-spot, bybit-spot, okx-spot`,
  );
}
const fundingMarketIds = parseFundingMarketIds(env.TRADE_FUTURES_FUNDING_MARKET_IDS);
// D-margin-07: invalid owner fee fraction fails boot; blank is fee unset (nothing is charged, J-3).
const liquidationFeeFraction = loadLiquidationFeeFraction(process.env);
const fundingMaxAbsRate = resolveFundingMaxAbsRateForBoot({ fundingMarketIds, maxAbsRateRaw: env.TRADE_FUTURES_FUNDING_MAX_ABS_RATE });
if (fundingMaxAbsRate) {
  app.log.info({ fundingMaxAbsRate }, 'futures funding |rate| bound is configured');
} else if (fundingMarketIds.length === 0) {
  app.log.info(
    'TRADE_FUTURES_FUNDING_MAX_ABS_RATE unset — funding markets empty; publish/settle still refuse rates until a max is set (no invented ceiling)',
  );
}
// Liquidation through the book (futures ADR slice 7): bound once the position service exists, below.
const matchedLiquidation: { current: MatchedLiquidationPort | null } = { current: null };
const futuresJobs = startFuturesJobs(
  futuresJobsHostDeps(env, {
    sql,
    ledger,
    matching,
    bus,
    venueMarkSource: venueMarkConfigured?.source ?? null,
    markBookFor: markBookResolver(parseIndexSpotMarkets(env.TRADE_FUTURES_INDEX_SPOT_MARKETS), {
      byId: (marketId) => trade.marketById(marketId),
      bySymbol: (symbol) => trade.marketBySymbol(symbol),
    }),
    liquidationFeeFraction,
    fundingMarketIds,
    fundingMaxAbsRate,
    onError: (name, err) => app.log.error({ err, job: name }, 'futures job tick failed'),
    matchedLiquidation,
  }),
);
const profitSource = optionalProfitSourceFromConfig(env.TRADE_FUTURES_PROFIT_SOURCE);
const maxLeverage = parseConfiguredMaxLeverage(env.TRADE_FUTURES_MAX_LEVERAGE);
if (profitSource) {
  app.log.info({ profitSource: profitSource.configured }, 'futures realised profit is bounded by this account');
} else {
  app.log.warn(
    { variable: 'TRADE_FUTURES_PROFIT_SOURCE' },
    'FUTURES IS DISABLED: no account is named to fund realised profit, so opens are refused and no profit can be paid.',
  );
}
const adlDisclosureAcks = sqlAdlDisclosureStore(sql);
const adlDisclosureEvents = sqlAdlDisclosureEventStore(sql);
// D-account-07: the identity level the published eligibility rules name. No agreement, quiz or notice gates an open
// (owner decision 2026-10-27, until launch prep).
const derivativesEligibility = sqlEligibilityStore(sql);
const derivativesGate = derivativesAccessGate({ eligibility: derivativesEligibility });
const futuresPriceBand = parsePriceBand(env.TRADE_FUTURES_PRICE_BAND);
// D-instruments-08: the operator's dynamic price range on the market's limits row, worked out by the futures.price_band
// job below. Anything short of a fresh working for the limits in force, an unreadable read included, is the static band.
const priceBands = sqlPriceBandStore(sql);
const futuresBandInForce = async (staticBand: Amount, marketId: string): Promise<BandInForce> => {
  try {
    const risk = await currentRisk(sql, marketId);
    return bandInForce({
      staticBand,
      settings: readPriceRangeSettings(risk),
      riskVersion: risk?.version ?? '0',
      current: await priceBands.current(marketId),
      now: new Date(),
      jobIntervalMs: env.TRADE_FUTURES_LIQ_INTERVAL_MS,
    });
  } catch (err) {
    app.log.error({ err, marketId }, 'the futures price band in force could not be read; the static band applies');
    return staticBandInForce(staticBand, 'unreadable');
  }
};
const futuresSlippageCapBps = async (marketId: string): Promise<number | null> =>
  (await operatorSlippageCapBps(sql, marketId)) ?? env.TRADE_MARKET_SLIPPAGE_CAP_BPS ?? null;
/** The perpetual rates an account pays now: the owner's schedule in force (TRADE_FEE_SCHEDULE `perpetual`) less its rank discount. */
const futuresFeeRates = async (userId: string) =>
  perpetualFeeRates(await feeScheduleAt(sql, feeSchedule, new Date()), (await perks.perksOf(userId)).feeDiscountBps);
const positions = new LayeredPositionService(sql, ledger, {
  accountAdmission: tradingControls,
  emailProof,
  marks: futuresJobs.marks,
  profitSource,
  bus,
  maxLeverage,
  // The same ladder the liquidation tick rates against: a withdrawal is refused when the ladder
  // would liquidate what is left. `policy` is unset until the owner publishes the D3 table.
  ladder: futuresJobs.ladderGate,
  // Futures orders through svc-matching (slice 6). Off unless TRADE_FUTURES_MATCHING_ENABLED is set; the band is parsed here,
  // so a malformed value stops boot rather than being read as a default.
  matchedOrders: {
    matching,
    enabled: env.TRADE_FUTURES_MATCHING_ENABLED,
    priceBand: futuresPriceBand,
    ...(futuresPriceBand !== null
      ? {
          priceBandFor: async (marketId: string) => (await futuresBandInForce(futuresPriceBand, marketId)).fraction,
        }
      : {}),
    lifecycleProof: (marketId) => trade.placeLifecycleProofForMarket(marketId),
    // The owner's perpetual block in force now, less the account's rank discount; an order keeps what it was accepted at.
    feeRates: futuresFeeRates,
    // As spot reads it: the operator's per-market cap, else the owner's; both blank refuses every market open.
    slippageCapBps: futuresSlippageCapBps,
    // The operator's open-interest limit and per-account share on the market's limits row; either blank refuses opens.
    openInterestLimits: async (marketId) => readOpenInterestLimits(await currentRisk(sql, marketId)),
  },
  assertDerivativesAccess: derivativesGate,
});
// Matched futures fills settle into the position book this service owns (futures ADR slice 6). The matching events
// are subscribed only now, with the sink bound: a fill or cancel replayed at boot for a resting futures order from an
// earlier process must reach the futures path, never fall through to spot (which ignores an order it does not know).
const matchedFuturesFills: { current: MatchedFillsSink | null } = { current: positions.matchedFills };
const stopTriggers = sqlStopTrigger(sql);
const subscriptions = await subscribeMatchingEvents(bus, trade, undefined, matchedFuturesFills, stopTriggers);
// The owner's own freeze (J-wallet-13 #1): every agent permission kept here for them is revoked at once, and their live
// runs and server-signed trading features stop, on identity's event (src/self-freeze-events.ts). Each door still reads the freeze itself before it acts.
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
// A support agent's account freeze from a request (J-support-public-20 #7): the same revokes, on identity's event.
subscriptions.push(await subscribeSupportAccountFreeze(bus, freezeConsumers));
subscriptions.push(await subscribeStaffAccountFreeze(bus, freezeConsumers));
// While TRADE_FUTURES_MATCHING_ENABLED is on, a liquidation works its tranche in the book instead of at the mark.
matchedLiquidation.current = positions.matchedLiquidation;
builderFeeWiring.scheduleJobs(futuresJobs.host);
// The lead's share of our builder fee on each copied venue fill (J-copy-bots-otc-06 #1 #3; copy/venue-fee-share.ts): recorded
// once the fill's Earn is booked, set aside from each collected claim, then owed to the lead, with the collect job's cadence.
// Blank share rate: it waits and records nothing.
if (venueCopy && userVenue && env.TRADE_BUILDER_FEE_COLLECT === 'on') {
  const venueFeeShareStore = new SqlVenueFeeShareStore(sql);
  const feeShareBuilder = parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS)?.address ?? '';
  futuresJobs.host.every('copy.venue_fee_shares', env.TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS, async () => {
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
// Matched-order upkeep on the liquidation cadence. Both run whatever TRADE_FUTURES_JOBS_ENABLED says, because resting
// orders and waiting fills exist whenever matched orders have been placed: resting orders whose limit has left the band
// around the mark come off the book, and fills that arrived while a position was busy are settled once it is free.
futuresJobs.host.every('futures.order_band', env.TRADE_FUTURES_LIQ_INTERVAL_MS, async () => {
  const sweep = await positions.cancelMatchedOrdersOutsideBand();
  for (const item of sweep.skipped) {
    app.log.error(
      { job: 'futures.order_band', marketId: item.marketId, reason: item.reason },
      'resting futures orders not checked against the band',
    );
  }
});
// The dynamic price range (D-instruments-08): each market whose operator range is set is worked out once per its cadence,
// from the mark and the futures book's own mid, and the band in force and every change to it are kept.
futuresJobs.host.every('futures.price_band', env.TRADE_FUTURES_LIQ_INTERVAL_MS, async () => {
  const tick = await runPriceBandTick({
    staticBand: futuresPriceBand,
    markets: () => sql<{ id: string; symbol: string }[]>`SELECT id, symbol FROM trade.markets WHERE kind = 'futures' ORDER BY id`,
    limitsFor: async (marketIds) => {
      const rows = await currentRiskForMarkets(sql, marketIds);
      return new Map([...rows].map(([id, risk]) => [id, { version: risk.version, settings: readPriceRangeSettings(risk) }]));
    },
    // The mark as the public ticker publishes it: a mark that fails the marking policy (stale, or too thin) is none.
    mark: async (marketId, symbol) => {
      const mark = await futuresJobs.publicMark(marketId, symbol);
      return mark == null ? null : parseAmount(mark.price);
    },
    bookMid: async (marketId) => {
      // The futures book's own mid, read as the trailing-stop pump reads a book (a thin or one-sided book is null).
      const mid = await trailingMarkSource.markPrice({ marketId, at: new Date() });
      return mid == null ? null : parseAmount(mid);
    },
    store: priceBands,
    now: () => new Date(),
  });
  for (const item of tick.failed) {
    app.log.error({ job: 'futures.price_band', marketId: item.marketId, err: item.message }, 'the futures price band was not worked out');
  }
  for (const item of tick.worked.filter((w) => w.changed)) {
    app.log.info(
      { job: 'futures.price_band', marketId: item.marketId, band: item.band, reason: item.reason },
      'futures price band changed',
    );
  }
});
futuresJobs.host.every('futures.fill_waits', env.TRADE_FUTURES_LIQ_INTERVAL_MS, async () => {
  const retry = await positions.retryWaitingMatchedFills(MATCHED_FILL_RETRY_BATCH);
  for (const item of retry.failed) {
    app.log.error({ job: 'futures.fill_waits', sequence: item.sequence, err: item.message }, 'a waiting futures fill failed to settle');
  }
});
futuresJobs.host.every(
  'futures.margin_adjust_reconcile',
  PositionService.reconcileIntervalMs(env.TRADE_FUTURES_LIQ_INTERVAL_MS),
  async () => {
    const sweep = await positions.reconcilePendingMarginAdjustments();
    for (const item of sweep.errored) {
      app.log.error(
        { job: 'futures.margin_adjust_reconcile', positionId: item.positionId, adjustmentId: item.adjustmentId, err: item.message },
        'a pending margin adjustment failed to reconcile',
      );
    }
  },
);
// One-tap reverse: a close and an open through the book under one request. Its reconciler reports, never places, and
// runs on the matched-order cadence whenever orders go through the book, since only then can a reverse be served.
const reverses = createReverseService({
  sql,
  place: (principal, input, context) => positions.placeMatchedOrder(principal, input, context),
});
if (env.TRADE_FUTURES_MATCHING_ENABLED) {
  futuresJobs.host.every('futures.reverse', env.TRADE_FUTURES_LIQ_INTERVAL_MS, async () => {
    await reverses.reconcile();
  });
}
const conditionalJobsConfig = {
  enabled: env.TRADE_FUTURES_CONDITIONAL_JOBS_ENABLED,
  intervalMs: env.TRADE_FUTURES_CONDITIONAL_JOBS_INTERVAL_MS,
};
const conditionalOrders = createConditionalOrderService({
  sql,
  triggerScheduled: conditionalTriggerScheduled(conditionalJobsConfig),
  publishedMark: async (marketId, symbol) => {
    const mark = await futuresJobs.publicMark(marketId, symbol);
    return mark?.price ?? null;
  },
  closeQuantity: (userId, positionId, input) => positions.closeQuantity(userId, positionId, input),
  placeLimit: refuseFuturesRestingLimit,
  // While futures orders go through the book the at-mark close is retired: a fired order places one reduce-only order
  // there instead, on the trader's standing instruction. A reduce-only order carries its position's leverage.
  placeReduce: env.TRADE_FUTURES_MATCHING_ENABLED
    ? (input, instructionId) => positions.placeMatchedOnInstruction({ ...input, leverage: 0n, reduceOnly: true }, instructionId)
    : null,
});
// A pre-liquidation stop (D-margin-04) is judged on the same tick as the conditional orders and closes through the
// same fired-order path, so it can be armed only while that tick runs and closes go through the book.
const riskStops = createRiskStopService({
  sql,
  triggerScheduled: conditionalTriggerScheduled(conditionalJobsConfig) && env.TRADE_FUTURES_MATCHING_ENABLED,
  figures: (userId, positionId, level) => positions.riskStopFigures(userId, positionId, level),
  fire: (input) => conditionalOrders.fireRiskStop(input),
  closeOrder: (userId, clientOrderId) => conditionalOrders.getByClientId(userId, clientOrderId),
  sync: (input) => conditionalOrders.syncRiskStop(input),
});
const conditionalJobs = startConditionalOrderJobs({
  config: conditionalJobsConfig,
  evaluate: async () => {
    // One after the other, so a stop's fresh close order is never placed by both at once; one failing never stops
    // the other, and the first error is reported.
    let failure: unknown = null;
    try {
      await conditionalOrders.evaluate({ enabled: true });
    } catch (err) {
      failure = err;
    }
    try {
      await riskStops.evaluate({ enabled: true });
    } catch (err) {
      failure ??= err;
    }
    if (failure != null) throw failure;
  },
  onError: (name, err) => app.log.error({ err, job: name }, 'futures conditional job tick failed'),
});
// J-charts-desk-18 #2: the feed watcher writes the feed event journal. It judges nothing while the owner's delayed
// boundary is blank (admin/feed-health.ts), so the interval is an operational tick, like svc-notify's alert sweep.
const feedWatch = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'feed watch tick failed') });
feedWatch.every('feed-watch', FEED_WATCH_INTERVAL_MS, async () => {
  const r = await runFeedWatchTick(sql);
  if (r.drops > 0 || r.reconnects > 0) app.log.info({ ...r }, 'feed watch wrote journal rows');
});
const candleJobs = startCandleJobs({
  sql,
  config: {
    enabled: env.TRADE_CANDLE_JOBS_ENABLED,
    intervalMs: env.TRADE_CANDLE_JOBS_INTERVAL_MS,
    marketIds: parseCandleMarketIds(env.TRADE_CANDLE_JOBS_MARKET_IDS),
    timeframes: parseCandleTimeframes(env.TRADE_CANDLE_JOBS_TIMEFRAMES),
    limit: env.TRADE_CANDLE_JOBS_LIMIT,
  },
  onError: (name, err) => app.log.error({ err, job: name }, 'candle job tick failed'),
  onResult: (r) => {
    if (r.written > 0) {
      app.log.info(
        { marketId: r.marketId, timeframe: r.timeframe, candleCount: r.candleCount, written: r.written },
        'candle materialize ok',
      );
    }
  },
});
const historyDatasets = new SqlHistoryDatasets(sql, {
  bookIntervalMs: env.TRADE_HISTORY_BOOK_INTERVAL_MS,
  // With our own book off (the launch desk) the published files are the venue's public prints and book.
  source: env.TRADE_SPOT_ENABLED ? 'own_book' : 'venue',
});
const historyJobs = startHistoryJobs({
  history: historyDatasets,
  // The venue's public prints and book on each spot market we list, read through the door; off with the door.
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
  markets: () => trade.markets(MARKETS_LIMIT_MAX),
  depth: (marketId, limit) => matching.depth(marketId, limit),
  bookIntervalMs: env.TRADE_HISTORY_BOOK_INTERVAL_MS,
  buildIntervalMs: env.TRADE_HISTORY_JOBS_INTERVAL_MS,
  onError: (name, err) => app.log.error({ err, job: name }, 'history job tick failed'),
});
const trailingMarkJobs = startTrailingMarkJobs({
  config: {
    enabled: env.TRADE_TRAILING_MARK_JOBS_ENABLED,
    intervalMs: env.TRADE_TRAILING_MARK_JOBS_INTERVAL_MS,
    marketIds: parseCandleMarketIds(env.TRADE_TRAILING_MARK_JOBS_MARKET_IDS),
  },
  source: trailingMarkSource,
  postMark: (marketId, mark) => matching.markTrailingStops(marketId, mark),
  onError: (name, err) => app.log.error({ err, job: name }, 'trailing mark tick failed'),
  onResult: (r) => {
    if (r.applied) app.log.info({ marketId: r.marketId }, 'trailing stops walked with the mark');
  },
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
const mmMidSource = createMmMidSourceFromConfig({
  midsEnv: env.TRADE_MM_SEED_MIDS,
  midFromVenue: env.TRADE_MM_SEED_MID_FROM_VENUE,
  venueAdapter: venuePublicAdapter,
  resolveVenueSymbol: (marketId) => venueMarkSymbols.get(marketId) ?? null,
  ...(venueBookPort ? { bookForSymbol: venueBookPort } : {}),
});
// An operator row whose mid source is `venue` reads the outside venue's mid alone, never TRADE_MM_SEED_MIDS; with no
// venue adapter wired there is none, and such a row places nothing (J-cex-spot-20 #5).
const mmVenueOnlyMid = venuePublicAdapter
  ? createVenueMmMidSource({
      adapter: venuePublicAdapter,
      resolveSymbol: (marketId) => venueMarkSymbols.get(marketId) ?? null,
      ...(venueBookPort ? { bookForSymbol: venueBookPort } : {}),
    })
  : null;
const mmSeedTargets = parseMmSeedTargets(env.TRADE_MM_SEED_MARKETS);
const mmSeedJobs = startMmSeedJobs({
  ledger,
  matching,
  midSource: mmMidSource,
  marketFor: async (marketId) => {
    const m = await trade.marketById(marketId);
    if (!m) return null;
    return m;
  },
  marketLifecycle,
  now: () => new Date(),
  futuresEnabled: env.TRADE_FUTURES_ENABLED,
  config: {
    enabled: env.TRADE_MM_SEED_ENABLED,
    intervalMs: env.TRADE_MM_SEED_INTERVAL_MS,
    halfSpreadBps: env.TRADE_MM_SEED_HALF_SPREAD_BPS,
    stepBps: env.TRADE_MM_SEED_STEP_BPS,
    levels: env.TRADE_MM_SEED_LEVELS,
    qtyPerLevel: env.TRADE_MM_SEED_QTY,
    targets: mmSeedTargets,
  },
  statePath: env.TRADE_MM_SEED_STATE_PATH,
  operatorSeedAllows: (marketId) => readOperatorSeedAllows(sql, marketId),
  // J-cex-spot-20 #5: the approved seeding rows; once any exists they replace the TRADE_MM_SEED_* bootstrap.
  operatorConfigs: () => operatorSeedTargets(sql),
  venueMidSource: mmVenueOnlyMid,
  recordSeededOrder: async (row) => {
    await sql`INSERT INTO trade.orders (id, user_id, market_id, side, type, price, qty, status, tif, hold_asset, hold_amount, fee_discount_bps, seeded, lifecycle_proof, session_id, api_key_id) VALUES (${row.orderId}, ${HOUSE_MM_USER_UUID}, ${row.marketId}, ${row.side}, ${'limit'}, ${row.price}::numeric, ${row.qty}::numeric, ${'open'}, ${'PO'}, ${row.holdAsset}, ${row.holdAmount}::numeric, ${0}, ${true}, ${JSON.stringify(row.lifecycleProof)}::text::jsonb, ${null}, ${HOUSE_MM_API_KEY_ID}) ON CONFLICT (id) DO NOTHING`;
  },
  onError: (name, err) => app.log.error({ err, job: name }, 'mm seed job tick failed'),
  onResult: (marketId, result) => {
    if ('skipped' in result) {
      app.log.info({ marketId, skipped: result.skipped }, 'mm seed skipped');
    } else if (result.ok) {
      app.log.info({ marketId, mid: result.mid, placements: result.placements.length }, 'mm seed ok');
    } else {
      app.log.warn({ marketId, reason: result.reason }, 'mm seed failed');
    }
  },
});
// The copy driver: copies each new leader fill for every active follow with a place grant (CB-copy-10).
const copyMirrorJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'copy mirror sweep tick failed') });
if (parseCopyPlaceMirrorFlag(process.env.TRADE_COPY_PLACE_MIRROR)) {
  copyMirrorJobs.every('trade.copy_mirror_sweep', env.TRADE_COPY_MIRROR_SWEEP_INTERVAL_MS, async () => {
    const result = await copy.runMirrorSweep({
      onFollowFailed: (followId, err) => app.log.error({ err, followId }, 'copy mirror sweep — this follow is tried again next sweep'),
    });
    if (result.refused > 0) app.log.warn(result, 'copy mirror sweep — some leader fills were not copied (reasons on the mirror trail)');
  });
}
// The limit-convert sweep (J-cex-spot-11 #8): blank interval, no sweep, and no limit convert can be placed.
const limitConvertJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'limit convert sweep tick failed') });
if (env.TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS !== null) {
  limitConvertJobs.every('trade.convert_limit_sweep', env.TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS, async () => {
    await trade.sweepLimitConverts({
      onFailed: (id, err) => app.log.error({ err, limitConvertId: id }, 'limit convert sweep — this one is tried again next tick'),
    });
  });
}
// The grid's tick runs with the algo scheduler: off, a grid places its first levels and then waits.
const gridJobs = createJobHost({ onError: (name, err) => app.log.error({ err, job: name }, 'grid tick failed') });
const gridPasses = serialPasses(() => grid.tickAll());
const algoPasses = serialPasses(() => trade.tickAllAlgos());
registerBotPassDoor(app, {
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  jobsEnabled: env.TRADE_ALGO_JOBS_ENABLED,
  pass: async () => ({ grids: await gridPasses.pass(), algos: await algoPasses.pass() }),
});
if (env.TRADE_ALGO_JOBS_ENABLED) gridJobs.every('trade.grid_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => gridPasses.tick());
if (env.TRADE_ALGO_JOBS_ENABLED && venueGrid)
  gridJobs.every('trade.venue_grid_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => venueGrid.tickAll());
// The recurring buy's slots run with the algo scheduler: off, a rule is saved and waits.
if (env.TRADE_ALGO_JOBS_ENABLED && recurringBuys)
  gridJobs.every('trade.recurring_buy_tick', env.TRADE_ALGO_JOBS_INTERVAL_MS, () => recurringBuys.tickAll());
const algoJobs = startAlgoJobs({
  trade: { tickAllAlgos: () => algoPasses.tick() },
  config: { enabled: env.TRADE_ALGO_JOBS_ENABLED, intervalMs: env.TRADE_ALGO_JOBS_INTERVAL_MS },
  recordHeartbeat: () => recordSchedulerHeartbeat(sql, schedulerInstanceId(), new Date()),
  onError: (name, err) => app.log.error({ err, job: name }, 'algo job tick failed'),
});
const optionsExerciseJobs = startOptionsExerciseJobs({
  sql,
  ledger,
  config: {
    enabled: env.TRADE_OPTIONS_JOBS_ENABLED,
    intervalMs: env.TRADE_OPTIONS_JOBS_INTERVAL_MS,
    settlementAssetLaw: env.TRADE_OPTIONS_SETTLEMENT_ASSET_LAW,
    settlementFixing: env.TRADE_OPTIONS_SETTLEMENT_FIXING,
  },
  onError: (name, err) => app.log.error({ err, job: name }, 'options exercise job tick failed'),
});
const holdUnknownSweep = startHoldUnknownSweepJobs({
  trade,
  config: {
    enabled: env.TRADE_HOLD_UNKNOWN_SWEEP_ENABLED,
    intervalMs: env.TRADE_HOLD_UNKNOWN_SWEEP_INTERVAL_MS,
    cancelAllAfterIntervalMs: env.TRADE_CANCEL_ALL_AFTER_SWEEP_INTERVAL_MS,
  },
  onError: (name, err) => app.log.error({ err, job: name }, 'hold-unknown sweep tick failed'),
  onCancelAllAfterAlert: (r) =>
    app.log.error(r, 'cancel-all-after sweep — a countdown could not cancel (unresolved cancel, or its stored authority lapsed)'),
  onBracketAlert: (r) => app.log.error(r, 'bracket exit sweep — a filled entry has no exit (grant gone) or an exit could not be placed'),
  onUnpaidFillAlert: (r) =>
    app.log.error(
      { examined: r.examined, paid: r.paid, unpaid: r.unpaid, unclosed: r.unclosed },
      'UNPAID FILL — a fill is written to trade.fills but the ledger has not paid it, or a paid one left its order unclosed; those orders stay open with their holds',
    ),
  onStrandedHoldAlert: (r) =>
    app.log.error({ examined: r.examined, stranded: r.stranded }, 'STRANDED HOLD — a closed order still has money in its hold account'),
  onResult: (r) => {
    if (r.alerts.length === 0) return;
    app.log.error(
      {
        examined: r.examined,
        booked: r.booked,
        absent: r.absent,
        stillUnknown: r.stillUnknown,
        alerts: r.alerts,
      },
      'hold-unknown sweep — order.hold reply was lost',
    );
  },
});
const reconcileJobs = startEngineLedgerReconcileJobs({
  sql,
  ledger,
  matching,
  config: { enabled: env.TRADE_RECONCILE_JOBS_ENABLED, intervalMs: env.TRADE_RECONCILE_JOBS_INTERVAL_MS },
  onError: (name, err) => app.log.error({ err, job: name }, 'engine-ledger reconcile job tick failed'),
  onResult: (r) => {
    if (r.marketIdDrift.drifted) {
      app.log.warn(
        {
          tradeCount: r.marketIdDrift.tradeCount,
          engineCount: r.marketIdDrift.engineCount,
          onlyInTrade: r.marketIdDrift.onlyInTrade,
          onlyInEngine: r.marketIdDrift.onlyInEngine,
        },
        'engine-ledger market-id DRIFT',
      );
    }
    if (r.plan.refusals.length > 0) {
      app.log.warn({ checked: r.report.checked, refusals: r.plan.refusals.length }, 'engine-ledger reconcile REFUSE');
    }
    if (r.deleted.length > 0) {
      app.log.info({ deleted: r.deleted }, 'engine-ledger reconcile auto-deleted unfunded pending');
    }
  },
});
app.get('/health', async () => ({
  ok: true,
  service: env.SERVICE_NAME,
  venueLatency: presentVenueLatencyHealth(venuePublicAdapter, new Date(), { streamEnabled: env.TRADE_VENUE_MARK_STREAM }),
  mmSeed: presentMmSeedHealth({
    enabled: env.TRADE_MM_SEED_ENABLED,
    targetCount: mmSeedTargets.length,
    operatorTick: env.TRADE_MM_SEED_INTERVAL_MS != null,
  }),
  futuresJobs: presentFuturesJobsHealth({
    enabled: env.TRADE_FUTURES_JOBS_ENABLED,
    fundingMarketCount: fundingMarketIds.length,
    fundingMaxAbsRateConfigured: fundingMaxAbsRate !== null,
    fundingIntervalConfigured: env.TRADE_FUTURES_FUNDING_INTERVAL_MS != null,
    venueMarkConfigured: venueMarkConfigured != null,
  }),
  insuranceListing: presentInsuranceListingPolicy(),
}));
app.get('/ready', async (_req, reply) => {
  if (!env.TRADE_SPOT_ENABLED) return reply.code(503).send({ ready: false, reason: 'trade.spot flag is off' });
  const sequences = await checkEngineSequences({
    sql,
    markets: () => trade.markets(MARKETS_LIMIT_MAX),
    // Null only for a positively missing book; an outage or malformed reply throws and is reported unavailable.
    engineSequence: (marketId) => probeEngineSequence((id) => matching.depth(id, 1), marketId),
  });
  if (sequences.regressions.length > 0) {
    const reason = describeRegressions(sequences.regressions);
    app.log.error({ regressions: sequences.regressions, unavailable: sequences.unavailable }, reason);
    return reply.code(503).send({
      ready: false,
      reason,
      markets: sequences.regressions.map((r) => r.symbol),
      unavailable: sequences.unavailable.map((u) => u.symbol),
    });
  }
  if (sequences.unavailable.length > 0) {
    const reason = describeUnavailable(sequences.unavailable);
    app.log.warn({ unavailable: sequences.unavailable }, reason);
    return reply.code(503).send({ ready: false, reason, markets: sequences.unavailable.map((u) => u.symbol) });
  }
  return { ready: true, engineSequences: { checked: sequences.checked, unjudged: sequences.unjudged } };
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
  depth: (marketId, limit) => matching.depth(marketId, limit),
  publicTape: (marketId, limit, sinceMs) => trade.publicTape(marketId, limit, sinceMs),
  candles: (marketId, timeframe, limit, sinceMs) => trade.candles(marketId, timeframe, limit, sinceMs),
  history: historyDatasets,
  tickerStats: createTickerStatsReader(sql, { ttlMs: 3000 }),
  lifecycleForMarket: (market) => trade.marketLifecycleSnapshot(market),
  maintenanceBoard: createMarketMaintenanceReader({ notifyUrl: env.NOTIFY_URL }),
  rulebook: createMatchingRulebookReader(env.MATCHING_URL),
  bookHalt: async (market) => {
    const board = await matching.listMarkets();
    return bookHaltFromBoard(board, market.id);
  },
  pairRiskForMarkets: async (markets) => {
    const risks = await currentRiskForMarkets(
      sql,
      markets.map((m) => m.id),
    );
    return new Map(markets.map((m) => [m.id, presentPairRisk(m, risks.get(m.id) ?? null, env.TRADE_MARKET_SLIPPAGE_CAP_BPS)]));
  },
  onPairRulesReadError: (err) => app.log.warn({ err }, 'GET /api/v1/markets: pair rules read failed; pairRules/pairHalt null'),
  fundingRateForMarket: async (marketId, _symbol) => {
    const entry = futuresJobs.getPublishedRate(marketId);
    if (!entry) return null;
    return {
      fundingRate: entry.rate,
      fundingTimestamp: entry.asOfMs,
      fundingDatetime: new Date(entry.asOfMs).toISOString(),
      nextFundingTimestamp: null,
      markPrice: await futuresJobs.markPrice(marketId),
      indexPrice: null,
    };
  },
  futuresTestSeed: env.TRADE_FUTURES_TEST_SEED,
  futuresMatchingEnabled: env.TRADE_FUTURES_MATCHING_ENABLED,
  ...(userVenue ? { venueSpotMarkets: async () => (await userVenue.markets()).value } : {}),
  algo: { createEnabled: env.TRADE_ALGO_ENABLED, jobsEnabled: env.TRADE_ALGO_JOBS_ENABLED },
  futures: {
    jobsEnabled: env.TRADE_FUTURES_JOBS_ENABLED,
    orderableEnabled: env.TRADE_FUTURES_ENABLED,
    profitSourceConfigured: profitSource != null,
    fundingMaxAbsRateConfigured: env.TRADE_FUTURES_FUNDING_MAX_ABS_RATE.trim() !== '',
    fundingMarketCount: fundingMarketIds.length,
    venueMarkConfigured: venueMarkConfigured != null,
    fundingIntervalConfigured: env.TRADE_FUTURES_FUNDING_INTERVAL_MS != null,
    maxLeverage: maxLeverage == null ? null : formatAmount(maxLeverage),
  },
});
registerConditionalOrdersRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  orders: conditionalOrders,
  // While futures orders go through the book, its routes own /api/v1/futures/orders (private-rest.ts).
  restingRefusal: !env.TRADE_FUTURES_MATCHING_ENABLED,
});
registerRiskStopRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  stops: riskStops,
});
registerFuturesTickerRest(app, {
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  markForMarket: (marketId, symbol) => futuresJobs.publicMark(marketId, symbol),
  fundingForMarket: (marketId) => futuresJobs.getPublishedRate(marketId),
  factsForMarket: (marketId, nowMs) => readFuturesTickerFacts(sql, marketId, new Date(nowMs)),
});
registerPositionPreviewRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  markForMarket: (marketId, symbol) => futuresJobs.publicMark(marketId, symbol),
  leverageCap: maxLeverage,
  // The band, slippage cap and max-order the order path holds an open to, read the same way it reads them.
  priceBand: futuresPriceBand,
  ...(futuresPriceBand !== null ? { priceBandInForce: (marketId: string) => futuresBandInForce(futuresPriceBand, marketId) } : {}),
  slippageCapBps: futuresSlippageCapBps,
  maxOrder: () => {
    const resolved = resolveAdmissionLimits();
    return 'refusal' in resolved ? null : resolved.limits.maxOrder;
  },
  // The rate an opening order would keep as taker, from the same schedule the order path reads.
  takerFeeBps: async (userId) => (await futuresFeeRates(userId)).takerBps,
  // The liquidation tick's own ladder and depth (`liquidation-price.ts`); no published ladder or no readable depth is
  // null, which the preview refuses with its reason.
  liquidationPriceFor: async ({ market, side, size, markPrice, initialMargin }) => {
    const { policy, depth } = futuresJobs.ladderGate;
    if (!policy) return null;
    try {
      const depthNotional = await depth.depthNotional({ marketId: market.id, side, symbol: market.symbol });
      if (depthNotional == null || depthNotional <= 0n) return null;
      return liquidationPriceFor({ side, size, entryPrice: markPrice, margin: initialMargin, depthNotional, policy }).price;
    } catch {
      return null;
    }
  }, // The tier the order path would rate this order into, and whether it would ask for confirmTier (D-orders-10).
  riskTierFor: ({ userId, market, side, size, markPrice }) =>
    positions.riskTierCrossing({ userId, marketId: market.id, symbol: market.symbol, side, qty: size, mark: markPrice }),
  // The open-interest room the order path would size this open against (D-margin-05).
  openInterestFor: ({ userId, market }) =>
    positions.openInterestRoom({ userId, marketId: market.id, symbol: market.symbol, lotSize: market.lotSize }),
});
// The tier table and the margin and P&L calculator read the same ladder and depth as the liquidation tick and the
// preview, and the same taker rate as the order path (`risk-calculator.ts`).
registerRiskCalculatorRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  publishedLadder: () => futuresJobs.ladderGate.policy,
  depthNotional: (input) => futuresJobs.ladderGate.depth.depthNotional(input),
  leverageCap: maxLeverage,
  takerFeeBps: async (userId) => (await futuresFeeRates(userId)).takerBps,
});
// What counts as futures margin for the account, read the same way the opening order's haircut check reads it.
registerCollateralRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  settleAssets: async () => (await trade.markets(500)).filter((m) => m.kind === 'futures').map((m) => m.quoteAsset),
  figures: (userId, asset) => positions.collateralFigures(userId, asset),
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
registerPromoRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  budget: env.TRADE_PROMO_BUDGET,
  end: env.TRADE_PROMO_END,
});
registerSpotOrderPreviewRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  now: () => new Date(),
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  marketLifecycle,
  stopLimitEnabled: true,
  matchingHalt: async (marketId) => {
    const board = await matching.listMarkets();
    return { market: board.halted?.includes(marketId) === true, venue: board.venueHalted === true };
  },
  bestAsk: async (marketId) => {
    const depth = await matching.depth(marketId, 1);
    const best = depth.asks[0];
    return best ? parseAmount(best[0]) : null;
  },
  bestBid: async (marketId) => {
    const depth = await matching.depth(marketId, 1);
    const best = depth.bids[0];
    return best ? parseAmount(best[0]) : null;
  },
  operatorRisk: (market, userId, input) =>
    assertOperatorRiskOnPlace(sql, market, userId, input, async () => {
      const depth = await matching.depth(market.id, 1);
      const bid = depth.bids[0];
      const ask = depth.asks[0];
      return { bid: bid ? parseAmount(bid[0]) : null, ask: ask ? parseAmount(ask[0]) : null };
    }),
  spotEnabled: env.TRADE_SPOT_ENABLED,
  futuresEnabled: env.TRADE_FUTURES_ENABLED,
  optionsSettlementLawStamped: env.TRADE_OPTIONS_SETTLEMENT_ASSET_LAW.trim().length > 0,
  slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
  stopMarketCapBps: futuresSlippageCapBps,
  feeSchedule,
  feeScheduleNow: () => feeScheduleAt(sql, feeSchedule, new Date()),
  feeDiscountBps: async (userId) => (await perks.perksOf(userId)).feeDiscountBps,
  feeTier: (userId) => trade.feeTierAt(userId),
  availableBalance: async (userId, assetId) =>
    (await ledger.balances('user', userId))
      .filter((row) => row.account.kind === 'available' && row.account.assetId === assetId)
      .reduce((sum, row) => sum + row.amount, 0n),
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
// VIP trial passes granted by svc-campaigns (J-campaigns-14): the grant door, and a sweep that ends each pass once its
// span is over (a read of the fee tier ends it too, whichever comes first).
registerTierPassGrant(app, {
  sql,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  scheduleAt: (at) => feeScheduleAt(sql, feeSchedule, at),
});
// Paper option contracts past expiry: open paper orders expire and positions settle at intrinsic value.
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
const fundingHistory = memoryFundingHistory();
registerInternalFundingRate(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  publishFundingRate: (entry) => futuresJobs.publishFundingRate(entry),
  recordFundingHistory: (row) => fundingHistory.record(row),
  maxAbsRate: fundingMaxAbsRate,
  installRawBody: false,
  approvals: currentTradingRestrictApprovals() ?? identityApprovalBook(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
  writeAudit: (row) => writeOperatorAudit(sql, row),
});
registerFundingHistory(app, {
  marketBySymbol: (symbol) => trade.marketBySymbol(symbol),
  historyForMarket: async (marketId) => fundingHistory.list(marketId),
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
registerBuybackDoor(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  placeBuybackIocBuy: (input) => trade.placeBuybackIocBuy(input),
  installRawBody: false,
});
if (localTestTapeRetime) {
  registerLocalTestTapeRoutes(app, { internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, sql, installRawBody: false });
}
registerTestAgeDoor(app, {
  open: testAgeDoor,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  subjects: {
    'otc-quote': ageOtcQuote(sql),
    'recurring-buy': ageRecurringBuy(sql),
    'daily-loss-limit': ageDailyLossLimit(sql),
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
attachBoundClosePosition(app);
registerPrivateRest(app, {
  ownBookEnabled: env.TRADE_SPOT_ENABLED,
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
  orderQueue: (principal, orderId) =>
    readQueuePosition(
      {
        getOrder: (p, id) => trade.getOrder(p, id),
        marketById: (marketId) => trade.marketById(marketId),
        l3Queue: async (marketId, limit) => {
          if (!matching.l3Queue) throw new MatchingUnavailableError('the matching client has no native L3 read', 'trade.queue_unavailable');
          return matching.l3Queue(marketId, limit);
        },
        queueFillWindowSeconds: async () => (await readChartScalars(sql)).values.queueFillWindowSeconds,
        tradedThrough: (marketId, side, price, sinceMs) => trade.tradedThrough(marketId, side, price, sinceMs),
        now: () => new Date(),
      },
      principal,
      orderId,
    ),
  placeOrder: (principal, input) =>
    trade.placeOrder(
      principal,
      bindCombo(
        bindCollar(
          bindAuction(
            bindPeg(
              bindAon(
                bindMinQty(
                  bindOption(
                    bindTrailingStop(bindStopLimit(bindIceberg(bindFok(bindIoc(bindPostOnly(bindReduceOnly(bindExpireAt(input)))))))),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  cancelOrder: (principal, orderId) => trade.cancelOrder(principal, orderId),
  replaceOrder: (principal, orderId, input) => trade.replaceOrder(principal, orderId, input),
  amendOrder: (principal, orderId, input) => trade.amendOrder(principal, orderId, input),
  cancelAllOrders: (principal, marketId, kind) => trade.cancelAllOrders(principal, marketId, kind),
  armCancelAllAfter: (principal, timeoutSec) =>
    (trade as unknown as CancelAllAfterHost).armCancelAllAfter(
      principal,
      timeoutSec,
      env.TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC,
      env.TRADE_CANCEL_ALL_AFTER_SWEEP_INTERVAL_MS * 3,
    ),
  readCancelAllAfter: async (principal) => ({
    ...(await (trade as unknown as CancelAllAfterHost).readCancelAllAfter(principal)),
    published: env.TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC,
  }),
  massCancelOrders: (principal, marketId) => trade.massCancelOrders(principal, marketId),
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
  userBalances: (userId) => ledger.balances('user', userId),
  subAccountBalances: (subAccountId) => ledger.balances('subaccount', subAccountId),
  ...(env.TRADE_FUTURES_MATCHING_ENABLED
    ? {
        futuresOrders: {
          place: (principal, input, context) => positions.placeMatchedOrder(principal, input, context),
          placeSplit: (principal, input, context) => positions.placeMatchedSplit(principal, input, context),
          cancel: (principal, orderId) => positions.cancelMatchedOrder(principal, orderId),
          list: (principal, input) => positions.listMatchedOrders(principal.userId, input),
          get: (principal, orderId) => positions.getMatchedOrder(principal.userId, orderId),
          executions: (principal, input) => listFuturesExecutions(sql, principal.userId, input),
          entryProtection: { record: (userId, input) => conditionalOrders.recordEntryProtection(userId, input) },
          reverse: (principal, input, context) => reverses.reverse(principal, input, context),
        },
      }
    : {}),
  // D-ops-01: the same gates the open runs, asked one by one so every reason shows at once.
  gatedList: (subject) =>
    readGatedList(
      {
        markets: () => trade.markets(500),
        planeRefusal: () => positions.futuresExposureRefusal(),
        orderPathRefusal: () =>
          !env.TRADE_FUTURES_MATCHING_ENABLED
            ? { code: 'trade.futures_matching_disabled', message: 'Futures orders through the book are switched off on this deployment.' }
            : futuresPriceBand === null
              ? { code: FUTURES_PRICE_BAND_UNSET, message: 'The futures price band is unset on this deployment.' }
              : null,
        emailProved: async (userId) => (await emailProof.get(userId)) === 'accepted',
        orderable: (market) => orderableForListedMarket(market, env.TRADE_FUTURES_ENABLED),
        checkAccess: (who) => derivativesGate(who),
      },
      subject,
    ),
  listPositions: (principal, symbol, clientOpenId) => positions.listOpen(principal.userId, symbol, clientOpenId),
  listClosedPositions: (principal, input) => positions.listClosed(principal.userId, input),
  getPosition: (principal, positionId) => positions.get(principal.userId, positionId),
  openPosition: (principal, input) =>
    positions.open(
      {
        userId: principal.userId,
        symbol: input.symbol,
        side: input.side,
        size: parseAmount(input.size),
        leverage: parseAmount(input.leverage),
        marginMode: input.marginMode,
        collateralClass: input.collateralClass,
        clientOpenId: input.clientOpenId,
        ...(input.reduceOnly ? { reduceOnly: true as const } : {}),
        ...(input.positionMode ? { positionMode: input.positionMode } : {}),
      },
      principal,
      { region: input.region ?? null },
    ),
  closePosition: (principal, positionId) => positions.close(principal.userId, positionId),
  marginModeAudit: sqlMarginModeSwitchAudit(sql),
  closePositionQuantity: (principal, positionId, input) =>
    positions.closeQuantity(principal.userId, positionId, {
      quantity: parseAmount(input.quantity),
      clientCloseId: input.clientCloseId,
    }),
  closeAllPositions: (principal, input) => positions.closeAll(principal.userId, input),
  marginSummary: (principal, asset) => positions.marginSummary(principal.userId, asset),
  readAccountMode: (principal) => positions.readAccountMode(principal.userId),
  writeAccountMode: (principal, input) => positions.writeAccountMode(principal.userId, input),
  setLeverage: (principal, input) =>
    positions.setLeverage(
      {
        userId: principal.userId,
        symbol: input.symbol,
        leverage: parseAmount(input.leverage),
        positionId: input.positionId,
        clientAdjustmentId: input.clientAdjustmentId,
      },
      principal,
    ),
  addIsolatedMargin: (principal, input) =>
    positions.addIsolatedMargin({
      userId: principal.userId,
      symbol: input.symbol,
      amount: parseAmount(input.amount),
      positionId: input.positionId,
      clientAdjustmentId: input.clientAdjustmentId,
      collateralClass: input.collateralClass,
    }),
  reduceIsolatedMargin: (principal, input) =>
    positions.reduceIsolatedMargin({
      userId: principal.userId,
      symbol: input.symbol,
      amount: parseAmount(input.amount),
      positionId: input.positionId,
      clientAdjustmentId: input.clientAdjustmentId,
    }),
  getOpenMarginCall: async (principal, positionId) => {
    const row = await futuresJobs.marginCalls.getOpenForPosition(positionId);
    if (!row || row.userId !== principal.userId) return null;
    return presentMarginCallWire(row);
  },
  getAdlDisclosure: async (principal) => presentAdlDisclosureWire(await adlDisclosureAcks.getAck(principal.userId, ADL_DISCLOSURE_VERSION)),
  ackAdlDisclosure: async (principal) =>
    presentAdlDisclosureWire(await adlDisclosureAcks.recordAck(principal.userId, ADL_DISCLOSURE_VERSION, new Date())),
  listAdlDisclosureEvents: async (principal, limit) =>
    (await adlDisclosureEvents.listForUser(principal.userId, limit)).map(presentAdlActionDisclosureWire),
  convertExport: (principal, query) => trade.convertExport(principal, query),
  convert: trade,
  copyExport: (principal, query) => copy.exportMirrorTrail(principal, query),
  leadOrderGate: leadOrderGate((userId) => leaderDirectory.leadListing(userId)),
  leadTrading: leadDesk.trading,
  grid,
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
  // J-cex-spot-07 #5: the statement export on the venue's own records, when the user-venue door is on.
  venueStatements: userVenueRouter ? new VenueStatements(sql) : null,
  venueDeskUsers,
  venueMarginSamples: userVenueRouter ? venueMarginSamples : null,
  venueAdlAcks: userVenueRouter ? sqlVenueAdlAcks(sql) : null,
  venueBuilderFees: userVenueRouter ? builderFees.ofUser : null,
  algo: trade,
  rfqExport: (principal, query) => trade.rfqExport(principal, query),
  statements: { ledger: ledgerPages, exports: new StatementExports(sql, ledgerPages) },
  icebergDisplay: sqlIcebergDisplay(sql),
  stopTriggers,
  // A stop-market is bounded by the same per-market cap as a market order on its pair.
  stopMarketCapBps: futuresSlippageCapBps,
  ocoExits: (ids) => readOcoIntents(sql, ids),
  orderLinks: (ids) => readOrderLinks(sql, ids),
  orderHolds: (orders) => readOrderHolds(sql, orders),
  findClientOrder: (principal, input) => trade.findClientOrder(principal, input),
  listFundingPayments: (principal, positionId, cursor) => listFundingPayments(sql, principal.userId, positionId, cursor),
  listLiquidations: (principal) => listCallerLiquidations(sql, principal.userId),
  positionLiquidation: (principal, positionId) => loadPositionLiquidation(sql, principal.userId, positionId),
  listFuturesPayouts: async (principal) => ({ payouts: await listPayoutsForUser(sql, principal.userId) }),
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
    spotEnabled: env.TRADE_SPOT_ENABLED,
    futuresEnabled: env.TRADE_FUTURES_ENABLED,
    futuresJobsEnabled: env.TRADE_FUTURES_JOBS_ENABLED,
    conditionalJobsEnabled: env.TRADE_FUTURES_CONDITIONAL_JOBS_ENABLED,
    futuresJobs: futuresJobs.host.list(),
    venueMark: venueMarkConfigured ? { configured: true, symbolCount: venueMarkConfigured.symbolCount } : null,
    candleJobsEnabled: env.TRADE_CANDLE_JOBS_ENABLED,
    candleJobs: candleJobs.host.list(),
    trailingMarkJobsEnabled: env.TRADE_TRAILING_MARK_JOBS_ENABLED,
    trailingMarkJobs: trailingMarkJobs.host.list(),
    mmSeedEnabled: env.TRADE_MM_SEED_ENABLED,
    mmSeedJobs: mmSeedJobs.host.list(),
    algoJobsEnabled: env.TRADE_ALGO_JOBS_ENABLED,
    algoJobs: algoJobs.host.list(),
    copyMirrorJobs: copyMirrorJobs.list(),
    gridJobs: gridJobs.list(),
    optionsJobsEnabled: env.TRADE_OPTIONS_JOBS_ENABLED,
    optionsJobs: optionsExerciseJobs.host.list(),
    reconcileJobsEnabled: env.TRADE_RECONCILE_JOBS_ENABLED,
    reconcileJobs: reconcileJobs.host.list(),
    holdUnknownSweepEnabled: env.TRADE_HOLD_UNKNOWN_SWEEP_ENABLED,
    holdUnknownSweep: holdUnknownSweep.host.list(),
    trpc: true,
  },
  'svc-trade ready',
);
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      futuresJobs.stop();
      conditionalJobs.stop();
      candleJobs.stop();
      historyJobs.stop();
      trailingMarkJobs.stop();
      feeTierJobs.stop();
      mmSeedJobs.stop();
      algoJobs.stop();
      copyMirrorJobs.stopAll();
      feedWatch.stopAll();
      limitConvertJobs.stopAll();
      gridJobs.stopAll();
      optionsExerciseJobs.stop();
      reconcileJobs.stop();
      holdUnknownSweep.stop();
      await Promise.all([...venueMaintainedBooks.values()].map((b) => b.close()));
      await app.close();
      for (const subscription of subscriptions) await subscription.unsubscribe();
      await bus.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
