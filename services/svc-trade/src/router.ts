import { TRADE_COIN_FACTS } from '@intafaced/contracts/trade-coin-facts-procedures';
import { TRADE_HEADLINES } from '@intafaced/contracts/trade-headlines-procedures';
import { TRADE_DAY_LINES } from '@intafaced/contracts/trade-day-lines-procedures';
import { TRADE_OPTIONS_DAY_VOLUME } from '@intafaced/contracts/trade-options-volume-procedures';
import { unsetOptionsVolume, type OptionsVolumeReader } from './spot/options-outside-quotes.js';
import { unsetHeadlines, type HeadlinesReader } from './market-facts/headlines.js';
import { unsetCoinFacts, type CoinFactsReader } from './market-facts/coin-facts.js';
import { asFactsTrpc } from './market-facts/outside-json.js';
import type { VenueGrid } from './grid/venue-grid.js';
import type { RecurringBuys } from './recurring/recurring-buys.js';
import { recurringRouter } from './recurring/router.js';
import type { VenueAutoTopUp } from './venue/auto-top-up.js';
import { NO_DAY_LINES, type DayLinesReader } from './venue/venue-day-lines.js';
import { autoTopUpRouter } from './venue/auto-top-up-router.js';
import type { VenueRiskAlerts } from './venue/risk-alerts.js';
import { riskAlertsRouter } from './venue/risk-alerts-router.js';
import type { MarginUseWatch } from './venue/margin-use-watch.js';
import { marginUseWorkItemsRouter } from './venue/margin-use-router.js';
import type { VenueProfitLocks } from './venue/profit-lock.js';
import { profitLockRouter } from './venue/profit-lock-router.js';
import { tradeJournalRouter } from './venue/trade-journal-router.js';
import type { TradeJournalDeps } from './venue/trade-journal.js';
import type { VenueDailyLossLimits } from './venue/daily-loss-limit.js';
import { dailyLossRouter } from './venue/daily-loss-router.js';
import { ownAgentsRouter, type OwnAgentsDoor } from './venue/own-agents-router.js';
import type { VenueCoolDowns } from './venue/cool-down.js';
import { coolDownRouter } from './venue/cool-down-router.js';
import type { VenueTradeLimits } from './venue/trade-limit.js';
import { tradeLimitRouter } from './venue/trade-limit-router.js';
import { venueOrderLabelsRouter } from './venue/order-labels-router.js';
import { venueConvertRouter } from './venue/venue-convert-router.js';
import type { VenueConverts } from './venue/venue-convert.js';
import { entryExitsRouter } from './venue/entry-exits-router.js';
import { venueActionRouter, type ActionDoors } from './venue/venue-action-router.js';
import type { VenueEntryExits } from './venue/entry-exits.js';
import type { UserVenueDoor } from './venue/user-venue-door.js';
import { builderFeeAdminRouter, type BuilderFeeReconReader } from './builder-fee/builder-fee-admin.js';
import { agentDeskAdminRouter } from './venue/agent-desk-admin.js';
import { venueAccountAdminRouter } from './admin/venue-account-admin.js';
import type { VenueAccountReadDeps } from './admin/venue-account-read.js';
import { quantLiveAdminRouter } from './quant/live-run/halts-admin.js';
import type { StrategyHaltDesk } from './quant/live-run/halts.js';
import type { AgentDesk } from './venue/agent-desk.js';
import { z } from 'zod';
import { gridRouter } from './grid/router.js';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { venueReviewRouter, type VenueDoors } from './venue/venue-review-router.js';
import { tradeRefusal } from './record-refusal.js';
import { COPY_MY_COPY_FEES } from '@intafaced/contracts/trade-copy-procedures';
import type { GridService } from './grid/grid-service.js';
import type { Context } from '@intafaced/contracts';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import {
  JurisdictionError,
  mergeRouters,
  router,
  publicProcedure,
  scopedProcedure,
  serviceProcedure,
  TRPCError,
} from '@intafaced/contracts/trpc';
import { AuthError, requireTier, TIER_ORDER, type Principal } from '@intafaced/auth';
import { checkAccess } from '@intafaced/config';
import { formatAmount, parseAmount, LedgerError } from '@intafaced/ledger-client';
import { publicLedgerCode, publicLedgerMessage, SETTLEMENT_PENDING } from './ledger-public-code.js';
import { orderSideSchema, timeInForceSchema } from '@intafaced/contracts/order-enums';
import { TradeError, type FillRecord, type Market, type OrderRecord, type TimeInForce } from './spot/types.js';
import { MatchingNoBookError } from './spot/matching-client.js';
import { assertProductionUnsettledAssetClassListing, forexSettlementStatus } from './spot/forex-settlement.js';
import { fxNamedDegrade } from './spot/fx-product.js';
import {
  FillsMineLimitUnsetError,
  MarketsLimitUnsetError,
  OpenOrdersLimitUnsetError,
  OrderHistoryLimitUnsetError,
  publishedFillsMineLimit,
  publishedOpenOrdersLimit,
  type TradeService,
} from './spot/trade-service.js';
import { otcDeskLawStatusLine, UNPUBLISHED_OTC_DESK_LAW } from './otc/desk-law.js';
import { OTC_DESK_LAW_RESIDUAL, OtcError } from './otc/errors.js';
import { otcMakerRoutingStatus, OTC_MAKER_ROUTING_RESIDUAL } from './otc/maker-routing.js';
import { listOtcMakers, selectOtcMakers, UNPUBLISHED_OTC_MAKER_DIRECTORY } from './otc/maker-directory.js';
import { otcMidFeedStatus, OTC_MID_FEED_RESIDUAL } from './otc/mid-feed.js';
import type { OtcDeskService } from './otc/otc-service.js';
import { copyOpsStatusOutput, presentCopyOpsStatus, presentCustomerCopyDesk, unmountedCopyDeskFacts } from './copy/desk-status.js';
import { COPY_FEE_SHARE_RESIDUAL, COPY_JURISDICTION_RESIDUAL, CopyError } from './copy/errors.js';
import type { LeadDesk } from './copy/lead-applications.js';
import './desk/answers.js';
import './otc/answers.js';
import { signalsRouter } from './signals/router.js';
import type { SignalDesk } from './signals/signal-desk.js';
import type { PlatformPauseDesk } from './copy/platform-pauses.js';
import { TradeOpsError } from './admin/common.js';
import { logRefusalSpec } from './refusal-spec-log.js';
import { ListMyFollowsLimitUnsetError, publishedListMyFollowsLimit, type CopyService } from './copy/copy-service.js';
import { publishedCopyPageLimit, refuseLeaderDirectoryRanking } from './copy/leader-listing.js';
import { refusePnlLinkedCopyFee } from './copy/fee-share.js';
import { isPremarket } from './futures/premarket.js';
import { describeOptionsPolicy } from './spot/options-policy.js';
import { convertHistoryProcedures } from './convert/convert-history-router.js';
import { convertHistoryTrpcError } from './convert/convert-history.js';
import { deskTrpcError } from './desk/errors.js';
import { copyCloseTrpcError } from './copy/copy-close-errors.js';
import { VenueCopyRefusal } from './copy/venue-copy.js';
import { algoDeskProcedures, optionsDeskProcedures, rfqHistoryProcedures, scaleProcedures } from './desk/procedures.js';
import { presentAlgo, presentAlgoDesk, presentScheduleHonesty } from './algo/present.js';
import { tradingControlsRouter } from './controls/router.js';
import { TradingControlError, type TradingControls } from './controls/trading-controls.js';
import { tradeOpsAdminRouter } from './admin/router.js';
import { insuranceAdminRouter, type InsuranceTopupAdmin } from './admin/insurance-topup.js';
import { supportTradeSummaryRouter } from './support/router.js';
import { ownVenueActivityRouter, type OwnVenueActivityDeps } from './venue/own-activity-router.js';
import type { SupportTradeSummaryReader } from './support/trade-summary.js';
import type { TradeOpsAdmin } from './admin/service.js';
import { decimal, convertQuoteOutput, convertAcceptInput, convertTradeOutput } from '@intafaced/contracts/trade-call-schemas';
import {
  TRADE_COPY_MY_LEAD_APPLICATION,
  TRADE_COPY_LEAD_ELIGIBILITY,
  TRADE_COPY_APPLY_TO_LEAD,
  TRADE_COPY_MY_LEAD,
  TRADE_COPY_LEADER_TRADES,
  TRADE_COPY_FOLLOW,
  TRADE_COPY_CHECK_VENUE_FOLLOW,
  TRADE_COPY_AMEND_FOLLOW,
  TRADE_COPY_GRANT_SESSION_KEY,
  TRADE_COPY_KILL_SESSION_KEY,
  TRADE_COPY_CLOSE_COPIED_POSITION,
  TRADE_COPY_SKIP_LOG,
  TRADE_COPY_LEAD_EARNINGS,
  TRADE_COPY_LEAD_LEVEL,
  TRADE_COPY_LEAD_MISSIONS,
  TRADE_COPY_LEAD_TRADES,
  TRADE_COPY_LEAD_COPIERS,
  TRADE_COPY_PLATFORM_PAUSES,
  TRADE_COPY_DESK_STATUS,
  TRADE_COPY_LIST_MY_FOLLOWS,
  TRADE_COPY_PAUSE,
  TRADE_COPY_STOP,
  TRADE_COPY_DETACH,
  TRADE_COPY_RESUME,
  TRADE_COPY_LIST_LEADERS,
  TRADE_COPY_LEADER_PROFILE,
  TRADE_COPY_FOLLOW_POSITIONS,
  TRADE_COPY_COPIED_POSITIONS,
  TRADE_COPY_FLATTEN,
  TRADE_COPY_SET_PROFIT_SHARE,
  TRADE_COPY_SET_MAX_RATIO,
} from '@intafaced/contracts/trade-copy-records';
import {
  TRADE_CONVERT_PAIRS,
  TRADE_CONVERT_LIMITS,
  TRADE_CONVERT_LIMIT_PLACE,
  TRADE_CONVERT_LIMIT_CANCEL,
  TRADE_CONVERT_ROUTE,
  TRADE_CONVERT_QUOTE,
  TRADE_CONVERT_ACCEPT,
} from '@intafaced/contracts/trade-convert-procedures';
import {
  TRADE_ALGO_PROGRESS,
  TRADE_ALGO_PREVIEW_TWAP_SIZES,
  TRADE_ALGO_RESULT,
  TRADE_ALGO_GET,
  TRADE_ALGO_PAUSE,
  TRADE_ALGO_RESUME,
  TRADE_ALGO_CANCEL,
  TRADE_ALGO_POLICY,
  TRADE_ALGO_CREATE_TWAP,
} from '@intafaced/contracts/trade-algo-procedures';
import {
  TRADE_OTC_MAKERS_LIST,
  TRADE_OTC_ACCEPT,
  TRADE_OTC_SETTLE,
  TRADE_OTC_CONVERT_BOUNDS,
  TRADE_OTC_CONVERT_QUOTE,
  TRADE_OTC_DESK_STATUS,
} from '@intafaced/contracts/trade-otc-procedures';
import { TRADE_RFQ_GET, TRADE_RFQ_ACCEPT, TRADE_RFQ_EXPIRE, TRADE_RFQ_QUOTE } from '@intafaced/contracts/trade-rfq-procedures';
import { TRADE_OPTIONS_POLICY } from '@intafaced/contracts/trade-options-procedures';
import { TRADE_STAFF_ACCESS_MINE } from '@intafaced/contracts/trade-staff-access-procedures';

const copySignedDecimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'amounts are signed decimal strings with at most 18 decimal places');

const copyResultAssetOutput = z
  .object({
    quoteAsset: z.string(),
    tradingFee: copySignedDecimal.nullable(),
    tradingFeeReason: z.string().nullable(),
    leaderShare: copySignedDecimal.nullable(),
    leaderShareReason: z.string().nullable(),
    leaderShareSkippedReasons: z.array(z.string()),
    mirroredOrders: z.number().int(),
    fills: z.number().int(),
    realisedPnl: copySignedDecimal.nullable(),
    realisedPnlReason: z.string().nullable(),
    unrealisedPnl: copySignedDecimal.nullable(),
    unrealisedPnlReason: z.string().nullable(),
  })
  .strict();

const copyResultOutput = z
  .object({
    followId: z.string(),
    mirroredOrders: z.number().int(),
    fills: z.number().int(),
    rejects: z.number().int(),
    tradingFee: copySignedDecimal.nullable(),
    tradingFeeReason: z.string().nullable(),
    leaderShare: copySignedDecimal.nullable(),
    leaderShareReason: z.string().nullable(),
    realisedPnl: copySignedDecimal.nullable(),
    realisedPnlReason: z.string().nullable(),
    unrealisedPnl: copySignedDecimal.nullable(),
    unrealisedPnlReason: z.string().nullable(),
    assets: z.array(copyResultAssetOutput),
  })
  .strict();

const copyTrailRowOutput = z
  .object({
    eventId: z.string(),
    followId: z.string(),
    leaderFillId: z.string(),
    kind: z.string(),
    followerOrderId: z.string().nullable(),
    followerFillId: z.string().nullable(),
    quantity: copySignedDecimal.nullable(),
    price: copySignedDecimal.nullable(),
    basisPoints: z.string().nullable(),
    code: z.string().nullable(),
    occurredAt: z.string(),
  })
  .strict();

const copyTrailOutput = z
  .object({
    rows: z.array(copyTrailRowOutput),
    nextCursor: z.string().nullable(),
  })
  .strict();

const standingCaller = z.object({ userId: z.string().guid(), instructionId: z.string().guid() });

function requireBankCaller(service: string | null): void {
  if (service !== 'svc-bank') {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'standing-instruction convert is callable only by svc-bank' });
  }
}

const marketOutput = z.object({
  id: z.string().guid(),
  symbol: z.string(),
  base: z.string(),
  quote: z.string(),
  kind: z.enum(['spot', 'futures', 'options']),
  status: z.enum(['pending', 'active', 'halted', 'delisted']),
  tickSize: decimal,
  lotSize: decimal,
  minQty: decimal,
  maxQty: decimal.nullable(),
  minNotional: decimal,
  makerBps: z.number().int(),
  takerBps: z.number().int(),
  listedAt: z.string().nullable(),
  futuresContractStyle: z.enum(['perpetual', 'dated']).nullable(),
  futuresExpiryAt: z.string().nullable(),
  family: z.enum(['linear', 'inverse']).nullable(),
  settleAsset: z.string().nullable(),
  contractSize: decimal.nullable(),
  premarket: z.boolean(),
});

const orderOutput = z.object({
  id: z.string().guid(),
  clientOrderId: z.string().nullable(),
  marketId: z.string().guid(),
  side: orderSideSchema,
  type: z.enum(['market', 'limit']),
  price: decimal.nullable(),
  qty: decimal,
  filled: decimal,
  remaining: decimal,
  status: z.enum(['pending', 'open', 'filled', 'cancelled', 'rejected', 'expired', 'recovery_required', 'hold_unknown']),
  timeInForce: timeInForceSchema,
  holdAsset: z.string(),
  holdAmount: decimal,
  feeDiscountBps: z.number().int(),
  rejectCode: z.string().nullable(),
  recoveryReason: z.enum(['SUBMIT_UNKNOWN', 'CANCEL_UNKNOWN', 'AMEND_UNKNOWN', 'RECONCILIATION_REQUIRED']).nullable(),
  reconciliationKey: z.string().nullable(),
  timestamp: z.number().int(),
});

const placeAttemptOutput = z.object({
  userId: z.string().min(1),
  tier: z.enum(['none', 'basic', 'full', 'institutional']),
  clientOrderId: z.string().min(1).max(64),
  outcome: z.enum(['refused', 'unknown', 'accepted']),
  reason: z.string().nullable(),
  orderId: z.string().guid().nullable(),
});

const fillOutput = z.object({
  id: z.string().guid(),
  orderId: z.string().guid(),
  marketId: z.string().guid(),
  side: orderSideSchema,
  takerOrMaker: z.enum(['maker', 'taker']),
  price: decimal,
  amount: decimal,
  cost: decimal,
  fee: z.object({ cost: decimal, currency: z.string(), rateBps: z.number().int() }),
  timestamp: z.number().int(),
});

function presentMarket(market: Market) {
  const futuresStyle: 'perpetual' | 'dated' | null =
    market.kind === 'futures' ? (market.futuresContractStyle === 'dated' ? 'dated' : 'perpetual') : null;
  return {
    id: market.id,
    symbol: market.symbol,
    base: market.baseAsset,
    quote: market.quoteAsset,
    kind: market.kind,
    status: market.status,
    tickSize: formatAmount(market.tickSize),
    lotSize: formatAmount(market.lotSize),
    minQty: formatAmount(market.minQty),
    maxQty: market.maxQty === null ? null : formatAmount(market.maxQty),
    minNotional: formatAmount(market.minNotional),
    makerBps: market.makerBps,
    takerBps: market.takerBps,
    listedAt: market.listedAt?.toISOString() ?? null,
    futuresContractStyle: futuresStyle,
    futuresExpiryAt: market.futuresExpiryAt?.toISOString() ?? null,
    family: market.kind === 'futures' ? (market.futuresFamily ?? null) : null,
    settleAsset: market.kind === 'futures' ? (market.futuresSettleAsset ?? null) : null,
    contractSize: market.kind === 'futures' && market.contractSize != null ? formatAmount(market.contractSize) : null,
    premarket: isPremarket(market),
  };
}

function presentOrder(order: OrderRecord) {
  return {
    id: order.id,
    clientOrderId: order.clientOrderId,
    marketId: order.marketId,
    side: order.side,
    type: order.type,
    price: order.price === null ? null : formatAmount(order.price),
    qty: formatAmount(order.qty),
    filled: formatAmount(order.filledQty),
    remaining: formatAmount(order.qty - order.filledQty),
    status: order.status,
    timeInForce: order.tif,
    holdAsset: order.holdAsset,
    holdAmount: formatAmount(order.holdAmount),
    feeDiscountBps: order.feeDiscountBps,
    rejectCode: order.rejectCode,
    recoveryReason: order.recoveryReason,
    reconciliationKey: order.reconciliationKey,
    timestamp: order.createdAt.getTime(),
  };
}

function presentFill(fill: FillRecord) {
  return {
    id: fill.id,
    orderId: fill.orderId,
    marketId: fill.marketId,
    side: fill.side,
    takerOrMaker: fill.liquidity,
    price: formatAmount(fill.price),
    amount: formatAmount(fill.qty),
    cost: formatAmount(fill.quoteAmount),
    fee: { cost: formatAmount(fill.feeAmount), currency: fill.feeAsset, rateBps: fill.feeBps },
    timestamp: fill.ts.getTime(),
  };
}

function toTrpcError(err: unknown): TRPCError {
  const historyError = convertHistoryTrpcError(err);
  if (historyError) return historyError;
  const desk = deskTrpcError(err);
  if (desk) return desk;
  const copyClose = copyCloseTrpcError(err);
  if (copyClose) return copyClose;
  if (err instanceof VenueCopyRefusal) {
    return new TRPCError({ code: err.unavailable ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST', message: err.message, cause: err });
  }
  if (err instanceof StepUpCheckError) {
    const code = err.code === 'identity.step_up_required' ? 'FORBIDDEN' : 'SERVICE_UNAVAILABLE';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof TradingControlError) {
    let code: 'SERVICE_UNAVAILABLE' | 'CONFLICT' | 'FORBIDDEN' = 'FORBIDDEN';
    if (err.code === 'authority.unavailable') code = 'SERVICE_UNAVAILABLE';
    else if (err.code === 'operation.conflict') code = 'CONFLICT';
    return new TRPCError({
      code,
      message: err.message,
      cause: err,
    });
  }
  if (
    err instanceof FillsMineLimitUnsetError ||
    err instanceof OrderHistoryLimitUnsetError ||
    err instanceof OpenOrdersLimitUnsetError ||
    err instanceof MarketsLimitUnsetError ||
    err instanceof ListMyFollowsLimitUnsetError
  ) {
    return new TRPCError({ code: 'BAD_REQUEST', message: `${err.message} [${err.code}]`, cause: err });
  }

  if (err instanceof OtcError) {
    switch (err.code) {
      case 'trade.otc_quote_missing':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'trade.otc_not_owner':
      case 'trade.otc_stake_gate':
      case 'trade.otc_level_insufficient':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'trade.otc_desk_law_blank':
      case 'trade.otc_settle_refused':
      case 'trade.otc_stake_unavailable':
      case 'trade.otc_no_reference_price':
      case 'trade.otc_bad_spread':
      case 'trade.convert_bounds_not_set':
      case 'trade.rfq_allocation_refused':
      case 'trade.rfq_give_up_refused':
      case 'trade.rfq_missing_price':
      case 'trade.otc_makers_unset':
      case 'trade.otc_assets_unset':
      case 'trade.otc_level_unset':
      case 'trade.rfq_size_not_set':
      case 'feed.market':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
  }

  if (err instanceof CopyError) {
    switch (err.code) {
      case 'trade.copy_not_following':
      case 'trade.copy_leader_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'trade.copy_jurisdiction_blocked':
      case 'trade.copy_self_follow':
      case 'trade.copy_fee_share_killed':
      case 'trade.copy_pnl_fee_forbidden':
      case 'trade.copy_ranking_forbidden':
      case 'trade.copy_leader_resume_forbidden':
      case 'trade.tier_insufficient':
      case 'trade.copy_subaccount_refused':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'trade.copy_fee_share_blank':
      case 'trade.copy_jurisdiction_blank':
      case 'trade.copy_law_blank':
      case 'trade.copy_settle_refused':
      case 'trade.copy_settlement_window_required':
      case 'trade.copy_leader_fill_not_found':
      case 'trade.copy_auto_mirror_place_socket':
      case 'trade.copy_place_disabled':
      case 'trade.copy_unavailable':
      case 'trade.copy_session_key_missing':
      case 'trade.copy_session_key_revoked':
      case 'trade.copy_paused':
      case 'trade.copy_stopped':
      case 'trade.copy_detached':
      case 'trade.copy_flatten_refused':
      case 'trade.copy_flatten_drift':
      case 'trade.copy_flatten_unavailable':
      case 'trade.copy_flatten_partial':
      case 'trade.copy_leader_suspended':
      case 'trade.copy_leader_delisted':
      case 'trade.copy_leader_capacity_full':
      case 'trade.copy_tier_unset':
      case 'trade.copy_reserve_exceeds_balance':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
      case 'trade.copy_paper_live_forbidden':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
  }

  if (err instanceof TradeError) {
    switch (err.code) {
      case 'trade.market_not_found':
      case 'trade.order_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'trade.not_owner':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'trade.spot_disabled':
      case 'trade.market_not_tradable':
      case 'trade.market_kind_unsupported':
      case 'trade.futures_disabled':
      case 'trade.fx_not_spot':
      case 'trade.paper_fill_refused':
      case 'trade.email_proof_required':
      case 'trade.bots_verification_insufficient':
      case 'trade.bots_verification_level_not_set':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'trade.identity_unavailable':
        return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message, cause: err });
      case 'trade.perks_unavailable':
        return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: err.message, cause: err });
      case 'trade.dust_fill':
      case 'trade.fee_exceeds_fill':
      case 'trade.hold_uncovered':
      case 'trade.reconcile_unknown_engine_miss':
        return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
  }

  if (err instanceof JurisdictionError) {
    return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  }

  if (err instanceof AuthError) {
    return new TRPCError({ code: err.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN', message: err.message, cause: err });
  }

  if (err instanceof LedgerError) {
    const published = publicLedgerCode(err);
    if (published === err.code) return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    const message = publicLedgerMessage(err);
    const cause = new LedgerError(message, published);
    cause.cause = err;
    if (err.stack) cause.stack = err.stack;
    return new TRPCError({ code: published === SETTLEMENT_PENDING ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST', message, cause });
  }

  if (err instanceof MatchingNoBookError) {
    return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
  }

  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Request failed', cause: err });
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toTrpcError(err);
  }
}

type PlaceAttemptOutcome = 'refused' | 'unknown' | 'accepted';

interface StoredPlaceAttempt {
  readonly userId: string;
  readonly tier: Principal['tier'];
  readonly clientOrderId: string;
  outcome: PlaceAttemptOutcome;
  reason: string | null;
  orderId: string | null;
}

export class PlaceAttemptBook {
  private readonly byKey = new Map<string, StoredPlaceAttempt>();
  private readonly byClientOrderId = new Map<string, string[]>();

  constructor(private readonly maxRows = 10_000) {}

  private key(userId: string, clientOrderId: string): string {
    return `${userId}\0${clientOrderId}`;
  }

  record(row: StoredPlaceAttempt): void {
    const key = this.key(row.userId, row.clientOrderId);
    if (!this.byKey.has(key)) {
      if (this.byKey.size >= this.maxRows) this.evictOldest();
      const keys = this.byClientOrderId.get(row.clientOrderId) ?? [];
      keys.push(key);
      this.byClientOrderId.set(row.clientOrderId, keys);
    }
    this.byKey.set(key, row);
  }

  private evictOldest(): void {
    const oldest = this.byKey.keys().next();
    if (oldest.done) return;
    const key = oldest.value;
    const row = this.byKey.get(key);
    this.byKey.delete(key);
    if (!row) return;
    const keys = this.byClientOrderId.get(row.clientOrderId);
    if (!keys) return;
    const remaining = keys.filter((item) => item !== key);
    if (remaining.length === 0) this.byClientOrderId.delete(row.clientOrderId);
    else this.byClientOrderId.set(row.clientOrderId, remaining);
  }

  lookup(clientOrderId: string): StoredPlaceAttempt {
    const keys = this.byClientOrderId.get(clientOrderId) ?? [];
    if (keys.length === 0) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'place attempt not found' });
    }
    if (keys.length > 1) {
      throw new TRPCError({ code: 'CONFLICT', message: 'clientOrderId matches more than one account' });
    }
    const row = this.byKey.get(keys[0]!);
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'place attempt not found' });
    return row;
  }
}

function presentPlaceAttempt(row: StoredPlaceAttempt) {
  return {
    userId: row.userId,
    tier: row.tier,
    clientOrderId: row.clientOrderId,
    outcome: row.outcome,
    reason: row.reason,
    orderId: row.orderId,
  };
}

function isPlaceTimeout(err: unknown): boolean {
  if (err instanceof TradeError && err.code === 'trade.hold_unknown') return true;
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  const code = 'code' in err && typeof err.code === 'string' ? err.code : '';
  if (code === 'ETIMEDOUT' || code === 'ECONNABORTED' || code === 'ABORT_ERR') return true;
  return /\btimeout\b/i.test(err.message);
}

function refusalReason(err: unknown): string {
  if (err instanceof TradeError || err instanceof AuthError || err instanceof JurisdictionError) return err.code;
  if (err instanceof Error && 'code' in err && typeof err.code === 'string') return err.code;
  return 'refused';
}

interface CustodialPlaceInput {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly qty: string;
  readonly price?: string;
  readonly timeInForce?: TimeInForce;
  readonly clientOrderId: string;
  readonly subAccountId?: string;
}

function refuseCustodialTradeJurisdiction(ctx: Context & { principal: Principal }): void {
  const decision = checkAccess({
    module: 'trade',
    plane: 'fiat',
    region: ctx.region,
    kycTier: ctx.principal.tier,
  });
  if (!decision.allowed) throw new JurisdictionError(decision);
}

async function placeAttributedOrder(
  ctx: Context & { principal: Principal },
  input: CustodialPlaceInput,
  trade: TradeService,
  book: PlaceAttemptBook,
) {
  const principal = ctx.principal;
  const base = {
    userId: principal.userId,
    tier: principal.tier,
    clientOrderId: input.clientOrderId,
    orderId: null as string | null,
  };

  if (TIER_ORDER[principal.tier] < TIER_ORDER.basic) {
    book.record({
      ...base,
      outcome: 'refused',
      reason: 'tier.insufficient',
    });
    requireTier(principal, 'basic');
    throw new AuthError('Verification tier "basic" is required', 'tier.insufficient');
  }

  try {
    refuseCustodialTradeJurisdiction(ctx);
  } catch (err) {
    book.record({
      ...base,
      outcome: 'refused',
      reason: refusalReason(err),
    });
    throw err;
  }

  book.record({
    ...base,
    outcome: 'unknown',
    reason: null,
  });

  try {
    const order = await trade.placeOrder(principal, {
      symbol: input.symbol,
      side: input.side,
      type: input.type,
      qty: parseAmount(input.qty),
      price: input.price === undefined ? null : parseAmount(input.price),
      tif: input.timeInForce,
      clientOrderId: input.clientOrderId,
      subAccountId: input.subAccountId,
    });
    book.record({
      ...base,
      outcome: 'accepted',
      reason: null,
      orderId: order.id,
    });
    return presentOrder(order);
  } catch (err) {
    if (isPlaceTimeout(err)) {
      book.record({
        ...base,
        outcome: 'unknown',
        reason: null,
        orderId: null,
      });
      throw new TradeError('place outcome is unknown', 'trade.hold_unknown');
    }
    book.record({
      ...base,
      outcome: 'refused',
      reason: refusalReason(err),
      orderId: null,
    });
    throw err;
  }
}

export interface DeskFacts {
  readonly coins: CoinFactsReader;
  readonly headlines: HeadlinesReader;
  readonly optionsVolume: OptionsVolumeReader;
  readonly dayLines: DayLinesReader;
}

const inlineSchema1 = z.object({ kind: z.enum(['lead', 'bot_type', 'symbol']), value: z.string().trim().min(1).max(80) }).strict();
const inlineSchema2 = z.object({ ok: z.boolean(), service: z.literal('svc-trade') });
const inlineSchema3 = z.object({ limit: z.number().int().min(1).max(500) });
const inlineSchema4 = z.array(marketOutput);
const inlineSchema5 = z.object({ symbol: z.string().min(3) });
const inlineSchema6 = z
  .object({
    symbol: z.string().min(3),
    side: orderSideSchema,
    type: z.enum(['market', 'limit']),
    qty: decimal,
    price: decimal.optional(),
    timeInForce: timeInForceSchema.optional(),
    clientOrderId: z.string().min(1).max(64),
    subAccountId: z.string().guid().optional(),
  })
  .superRefine((order, ctx) => {
    if (order.type === 'limit' && order.price === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price'], message: 'a limit order requires a price' });
    }
    if (order.type === 'market' && order.price !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price'], message: 'a market order must not carry a price' });
    }
  });
const inlineSchema7 = z.object({ clientOrderId: z.string().min(1).max(64) }).strict();
const inlineSchema8 = z.object({ orderId: z.string().guid() });
const inlineSchema9 = z.object({ marketId: z.string().guid().optional() }).optional();
const inlineSchema10 = z.array(orderOutput);
const inlineSchema11 = z.object({ marketId: z.string().guid() });
const inlineSchema12 = z.array(orderOutput);
const inlineSchema13 = z.object({ orderId: z.string().guid() });
const inlineSchema14 = z
  .object({
    marketId: z.string().guid().optional(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .optional();
const inlineSchema15 = z.array(orderOutput);
const inlineSchema16 = z.object({
  marketId: z.string().guid().optional(),
  limit: z.number().int().min(1).max(500),
});
const inlineSchema17 = z.array(orderOutput);
const inlineSchema18 = z.object({ limit: z.number().int().min(1).max(500) });
const inlineSchema19 = z.array(fillOutput);
const inlineSchema20 = z.object({
  orderId: z.string().guid(),
  limit: z.number().int().min(1).max(500).optional(),
});
const inlineSchema21 = z.array(fillOutput);
const inlineSchema22 = z.object({ makerIds: z.array(z.string().max(120)).max(50) }).strict();
const inlineSchema23 = z
  .object({
    side: orderSideSchema,
    baseAsset: z.string().min(1).max(32),
    quoteAsset: z.string().min(1).max(32),
    qty: decimal,
    makerId: z.string().min(1).max(120).optional(),
    makerIds: z.array(z.string().max(120)).max(50).optional(),
  })
  .strict();
const inlineSchema24 = z.object({ quoteId: z.string().guid(), allocations: z.array(z.unknown()).min(1) }).strict();
const inlineSchema25 = z
  .object({
    quoteId: z.string().guid(),
    carryingAccount: z.string().min(1).max(120).optional(),
  })
  .strict();
const inlineSchema26 = z.object({
  assetClass: z.enum(['crypto', 'commodity', 'forex']),
  status: z.enum(['active', 'pending', 'halted', 'delisted']),
  paper: z.boolean(),
});
const inlineSchema27 = z.object({ followId: z.string().min(1).max(64) });
const inlineSchema28 = z.object({ followId: z.string().min(1).max(64) });
const inlineSchema29 = z.object({
  followId: z.string().min(1).max(64),
  limit: z.number().optional(),
  cursor: z.string().max(500).optional(),
});
const inlineSchema30 = z.object({ requestId: z.string().uuid() }).strict();
const inlineSchema31 = z.object({ requestId: z.string().uuid(), operationId: z.string().trim().min(1).max(128) }).strict();
const inlineSchema32 = z
  .object({ minTrackRecordDays: z.number().int().min(0).max(3650), clientRequestId: z.string().trim().min(1).max(128) })
  .strict();
const inlineSchema33 = z.object({ applicationId: z.string().uuid(), approvalId: z.string().trim().min(1).max(128) }).strict();
const inlineSchema34 = z
  .object({
    applicationId: z.string().uuid(),
    approvalId: z.string().trim().min(1).max(128),
    operationId: z.string().trim().min(1).max(128),
  })
  .strict();
const inlineSchema35 = z.object({ applicationId: z.string().uuid(), reason: z.string().min(3).max(500) }).strict();
const inlineSchema36 = z.object({ window: z.string().max(16).nullable() }).strict();
const inlineSchema37 = z.object({ followId: z.string().min(1).max(64) }).strict();
const inlineSchema38 = z.object({
  clientRequestId: z.string().min(1).max(200),
  leaderUserId: z.string().min(1).max(120),
  displayName: z.string().min(1).max(200),
  marketMode: z.enum(['spot', 'futures', 'bot', 'signal']).optional(),
  recordKind: z.enum(['verified_live', 'paper', 'backtest', 'imported', 'self_reported']),
  state: z.enum(['unlisted', 'listed', 'suspended', 'delisted']).optional(),
  tenureStart: z.string().max(40).nullable().optional(),
  assets: z.array(z.string().min(1).max(32)).max(64).optional(),
  capacity: z.number().int().nonnegative().nullable().optional(),
  strategyVersion: z.string().max(120).nullable().optional(),
  publishedReturn: z.string().max(80).nullable().optional(),
  maximumDrawdown: z.string().max(80).nullable().optional(),
  windowStart: z.string().max(40).nullable().optional(),
  windowEnd: z.string().max(40).nullable().optional(),
  netOfCosts: z.boolean().nullable().optional(),
  evidenceRef: z.string().max(500).nullable().optional(),
});
const inlineSchema39 = z.object({
  leaderRef: z.string().min(1).max(80),
  state: z.enum(['listed', 'suspended', 'delisted']),
  reason: z.string().min(1).max(500),
  clientRequestId: z.string().min(1).max(200),
});
const inlineSchema40 = z.object({
  followId: z.string().min(1).max(64),
  fillId: z.string().min(1).max(120),
  marketId: z.string().min(1).max(64),
  side: z.enum(['buy', 'sell']),
  qty: decimal,
  notional: decimal,
  sessionLoss: decimal.optional(),
  leaderSettings: z
    .object({
      maxAllocation: decimal.optional(),
      permittedInstruments: z.array(z.string().min(1).max(64)).max(64).optional(),
      maxLoss: decimal.optional(),
      maxSlippageBps: z.number().int().min(1).max(10_000).optional(),
      maxConcurrent: z.number().int().min(1).max(2_147_483_647).optional(),
      maxDrawdown: decimal.optional(),
    })
    .optional(),
});
const inlineSchema41 = z.object({
  followId: z.string().min(1).max(64),
  fillId: z.string().min(1).max(120),
  leaderPaper: z.boolean(),
});
const inlineSchema42 = z.object({
  followId: z.string().min(1).max(64),
  fillId: z.string().min(1).max(120),
  followerFillId: z.string().min(1).max(120).optional(),
  assetId: z.string().min(1).max(32),
  followerFillNotional: decimal,
  protocolFeeBps: z.number().int().min(0).max(10_000),
});
const inlineSchema43 = z.object({ followId: z.string().min(1).max(64) });
const inlineSchema44 = z.object({
  followId: z.string().min(1).max(64),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.number().optional(),
  cursor: z.string().optional(),
});

export function createTradeRouter(
  trade: TradeService,
  otc?: OtcDeskService,
  copy?: CopyService,
  controls?: TradingControls,
  admin?: TradeOpsAdmin,
  insuranceTopups?: InsuranceTopupAdmin,
  supportSummary?: SupportTradeSummaryReader,
  leadDesk?: LeadDesk,
  grid?: GridService,
  platformPauses?: PlatformPauseDesk,
  builderFees?: BuilderFeeReconReader,
  venueActivity?: OwnVenueActivityDeps,
  signals?: SignalDesk,
  agentDesk?: AgentDesk | null,
  quantHalts?: StrategyHaltDesk | null,
  venueGrid?: VenueGrid | null,
  recurring?: RecurringBuys | null,
  autoTopUp?: VenueAutoTopUp | null,
  venueAccounts?: VenueAccountReadDeps | null,
  riskAlerts?: VenueRiskAlerts | null,
  journal?: TradeJournalDeps | null,
  dailyLoss?: VenueDailyLossLimits | null,
  venueDoor?: Pick<UserVenueDoor, 'orderLabelsOf' | 'withdrawUnsent' | 'orderByKey'> | null,
  profitLocks?: VenueProfitLocks | null,
  marginUse?: MarginUseWatch | null,
  entryExits?: VenueEntryExits | null,
  facts?: DeskFacts | null,
  coolDowns?: VenueCoolDowns | null,
  tradeLimits?: VenueTradeLimits | null,
  ownAgents?: OwnAgentsDoor | null,
  venueConverts?: VenueConverts | null,
  venues?: (VenueDoors & ActionDoors) | null,
) {
  const placeAttempts = new PlaceAttemptBook();
  const lead = async <T>(fn: (desk: LeadDesk) => Promise<T>): Promise<T> => {
    try {
      if (!leadDesk) throw new CopyError('Copy trading is not available', 'trade.copy_unavailable');
      return await fn(leadDesk);
    } catch (err) {
      if (err instanceof CopyError && err.code.startsWith('trade.copy_lead_')) {
        const code =
          err.code === 'trade.copy_lead_application_not_found'
            ? 'NOT_FOUND'
            : err.code === 'trade.copy_lead_criteria_unset'
              ? 'PRECONDITION_FAILED'
              : 'BAD_REQUEST';
        throw new TRPCError({ code, message: `${err.message} [${err.code}]`, cause: err });
      }
      if (err instanceof TradeOpsError)
        throw new TRPCError({ code: 'BAD_REQUEST', message: `${err.message} [trade_ops.${err.code}]`, cause: err });
      throw toTrpcError(err);
    }
  };
  const pauses = async <T>(fn: (desk: PlatformPauseDesk) => Promise<T>): Promise<T> => {
    try {
      if (!platformPauses) throw new TradeOpsError('copy_bots_pauses_unavailable', 'The copy and bots kill switch is not available');
      return await fn(platformPauses);
    } catch (err) {
      if (err instanceof TradeOpsError) {
        const code = err.code.endsWith('_not_found')
          ? 'NOT_FOUND'
          : err.code === 'copy_bots_pauses_unavailable'
            ? 'SERVICE_UNAVAILABLE'
            : err.code.startsWith('approval_') || err.code.startsWith('copy_bots_scope_') || err.code.startsWith('copy_bots_request_')
              ? 'CONFLICT'
              : 'BAD_REQUEST';
        throw new TRPCError({ code, message: `${err.message} [trade_ops.${err.code}]`, cause: err });
      }
      throw toTrpcError(err);
    }
  };
  const pauseScope = inlineSchema1;
  return router({
    accountControls: tradingControlsRouter(controls),
    admin: mergeRouters(
      tradeOpsAdminRouter(admin),
      insuranceAdminRouter(insuranceTopups),
      builderFeeAdminRouter(builderFees),
      agentDeskAdminRouter(agentDesk),
      venueAccountAdminRouter(venueAccounts),
      quantLiveAdminRouter(quantHalts),
    ),
    staffAccess: router({
      mine: mountRecord(
        TRADE_STAFF_ACCESS_MINE,
        async ({ ctx, input }) => {
          if (!admin) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'trade_ops_admin_unconfigured' });
          try {
            return await admin.staffAccessOf(ctx.principal, input);
          } catch (err) {
            if (err instanceof TradeOpsError)
              throw new TRPCError({ code: 'BAD_REQUEST', message: `${err.message} [trade_ops.${err.code}]`, cause: err });
            throw toTrpcError(err);
          }
        },
        tradeRefusal,
      ),
    }),
    support: supportTradeSummaryRouter(supportSummary),
    venue: ownVenueActivityRouter(venueActivity),
    signals: signalsRouter(signals),
    bots: router({ grid: gridRouter(grid, venueGrid), recurring: recurringRouter(recurring) }),
    autoTopUp: autoTopUpRouter(autoTopUp),
    riskAlerts: riskAlertsRouter(riskAlerts),
    profitLock: profitLockRouter(profitLocks),
    ...(marginUse ? { workItems: marginUseWorkItemsRouter(marginUse) } : {}),
    journal: tradeJournalRouter(journal),
    dailyLoss: dailyLossRouter(dailyLoss),
    coolDown: coolDownRouter(coolDowns),
    tradeLimit: tradeLimitRouter(tradeLimits),
    ownAgents: ownAgentsRouter(ownAgents),
    venueOrderLabels: venueOrderLabelsRouter(venueDoor),
    venueConvert: venueConvertRouter(venueDoor, venueConverts),
    venueReview: venueReviewRouter(venues),
    venueAction: venueActionRouter(venues),
    entryExits: entryExitsRouter(entryExits),
    health: publicProcedure.output(inlineSchema2).query(() => ({ ok: true, service: 'svc-trade' as const })),

    markets: router({
      list: publicProcedure
        .input(inlineSchema3)
        .output(inlineSchema4)
        .query(async ({ input }) => (await trade.markets(input.limit)).map(presentMarket)),

      get: publicProcedure
        .input(inlineSchema5)
        .output(marketOutput)
        .query(async ({ input }) => {
          const market = await trade.marketBySymbol(input.symbol);
          if (!market) throw new TRPCError({ code: 'NOT_FOUND', message: `market ${input.symbol} not found` });
          return presentMarket(market);
        }),
    }),

    orders: router({
      create: scopedProcedure('trade:write')
        .input(inlineSchema6)
        .output(orderOutput)
        .mutation(({ ctx, input }) => guard(() => placeAttributedOrder(ctx, input, trade, placeAttempts))),

      placeAttempt: scopedProcedure('admin:read')
        .input(inlineSchema7)
        .output(placeAttemptOutput)
        .query(({ input }) => presentPlaceAttempt(placeAttempts.lookup(input.clientOrderId))),

      cancel: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema8)
        .output(orderOutput)
        .mutation(({ ctx, input }) => guard(async () => presentOrder(await trade.cancelOrder(ctx.principal, input.orderId)))),

      cancelAll: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema9)
        .output(inlineSchema10)
        .mutation(({ ctx, input }) => guard(async () => (await trade.cancelAllOrders(ctx.principal, input?.marketId)).map(presentOrder))),

      massCancel: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema11)
        .output(inlineSchema12)
        .mutation(({ ctx, input }) => guard(async () => (await trade.massCancelOrders(ctx.principal, input.marketId)).map(presentOrder))),

      get: scopedProcedure('trade:read')
        .input(inlineSchema13)
        .output(orderOutput)
        .query(({ ctx, input }) => guard(async () => presentOrder(await trade.getOrder(ctx.principal, input.orderId)))),

      open: scopedProcedure('trade:read')
        .input(inlineSchema14)
        .output(inlineSchema15)
        .query(({ ctx, input }) =>
          guard(async () =>
            (await trade.openOrders(ctx.principal, input?.marketId, publishedOpenOrdersLimit(input?.limit))).map(presentOrder),
          ),
        ),

      history: scopedProcedure('trade:read')
        .input(inlineSchema16)
        .output(inlineSchema17)
        .query(({ ctx, input }) =>
          guard(async () => (await trade.orderHistory(ctx.principal, { marketId: input.marketId, limit: input.limit })).map(presentOrder)),
        ),
    }),

    fills: router({
      mine: scopedProcedure('trade:read')
        .input(inlineSchema18)
        .output(inlineSchema19)
        .query(({ ctx, input }) => guard(async () => (await trade.myFills(ctx.principal, input.limit)).map(presentFill))),

      forOrder: scopedProcedure('trade:read')
        .input(inlineSchema20)
        .output(inlineSchema21)
        .query(({ ctx, input }) =>
          guard(async () =>
            (await trade.fillsForOrder(ctx.principal, input.orderId, publishedFillsMineLimit(input.limit))).map(presentFill),
          ),
        ),
    }),

    standing: router({
      quote: serviceProcedure
        .input(
          standingCaller.extend({
            symbol: z.string().min(3),
            side: orderSideSchema,
            qty: decimal.optional(),
            quoteQty: decimal.optional(),
          }),
        )
        .output(convertQuoteOutput)
        .mutation(({ ctx, input }) => {
          requireBankCaller(ctx.service);
          return guard(async () => {
            return trade.standingConvertQuote(input.userId, input.instructionId, {
              symbol: input.symbol,
              side: input.side,
              qty: input.qty === undefined ? undefined : parseAmount(input.qty),
              quoteQty: input.quoteQty === undefined ? undefined : parseAmount(input.quoteQty),
            });
          });
        }),

      execute: serviceProcedure
        .input(standingCaller.extend(convertAcceptInput.shape))
        .output(convertTradeOutput)
        .mutation(({ ctx, input }) => {
          requireBankCaller(ctx.service);
          return guard(async () => {
            return trade.standingConvertExecute(input.userId, input.instructionId, {
              quoteId: input.quoteId,
              clientConvertId: input.clientConvertId,
              symbol: input.symbol,
              side: input.side,
              qty: input.qty === undefined ? undefined : parseAmount(input.qty),
              maxAvgPrice: input.maxAvgPrice === undefined ? null : parseAmount(input.maxAvgPrice),
            });
          });
        }),
    }),

    convert: router({
      pairs: mountRecord(TRADE_CONVERT_PAIRS, ({ ctx }) => guard(async () => trade.convertPairs(ctx.principal)), tradeRefusal),

      limitPlace: mountRecord(
        TRADE_CONVERT_LIMIT_PLACE,
        ({ ctx, input }) =>
          guard(async () =>
            trade.placeLimitConvert(ctx.principal, {
              symbol: input.symbol,
              side: input.side,
              amount: parseAmount(input.amount),
              targetRate: parseAmount(input.targetRate),
              clientLimitId: input.clientLimitId,
            }),
          ),
        tradeRefusal,
      ),

      limits: mountRecord(TRADE_CONVERT_LIMITS, ({ ctx }) => guard(async () => trade.limitConverts(ctx.principal)), tradeRefusal),

      limitCancel: mountRecord(
        TRADE_CONVERT_LIMIT_CANCEL,
        ({ ctx, input }) => guard(async () => trade.cancelLimitConvert(ctx.principal, input.id)),
        tradeRefusal,
      ),

      route: mountRecord(
        TRADE_CONVERT_ROUTE,
        ({ ctx, input }) => guard(async () => trade.convertRoute(ctx.principal, input)),
        tradeRefusal,
      ),

      quote: mountRecord(
        TRADE_CONVERT_QUOTE,
        ({ ctx, input }) =>
          guard(async () =>
            trade.convertQuote(ctx.principal, {
              symbol: input.symbol,
              side: input.side,
              qty: input.qty === undefined ? undefined : parseAmount(input.qty),
              quoteQty: input.quoteQty === undefined ? undefined : parseAmount(input.quoteQty),
            }),
          ),
        tradeRefusal,
      ),

      accept: mountRecord(
        TRADE_CONVERT_ACCEPT,
        ({ ctx, input }) =>
          guard(async () =>
            trade.convertAccept(ctx.principal, {
              quoteId: input.quoteId,
              clientConvertId: input.clientConvertId,
              symbol: input.symbol,
              side: input.side,
              qty: input.qty === undefined ? undefined : parseAmount(input.qty),
              maxAvgPrice: input.maxAvgPrice === undefined ? null : parseAmount(input.maxAvgPrice),
            }),
          ),
        tradeRefusal,
      ),

      execute: scopedProcedure('trade:write', { module: 'trade' })
        .input(convertAcceptInput)
        .output(convertTradeOutput)
        .mutation(({ ctx, input }) =>
          guard(async () =>
            trade.convertExecute(ctx.principal, {
              quoteId: input.quoteId,
              clientConvertId: input.clientConvertId,
              symbol: input.symbol,
              side: input.side,
              qty: input.qty === undefined ? undefined : parseAmount(input.qty),
              maxAvgPrice: input.maxAvgPrice === undefined ? null : parseAmount(input.maxAvgPrice),
            }),
          ),
        ),

      ...convertHistoryProcedures(trade),
    }),

    otc: router({
      deskStatus: mountRecord(
        TRADE_OTC_DESK_STATUS,
        () => {
          if (!otc) {
            const deskLaw = OTC_DESK_LAW_RESIDUAL;
            return {
              published: false,
              statusLine: otcDeskLawStatusLine(UNPUBLISHED_OTC_DESK_LAW),
              residual: deskLaw,
              assets: null,
              minTier: null,
              makerRouting: otcMakerRoutingStatus(),
              midFeed: otcMidFeedStatus(),
              residuals: {
                deskLaw,
                assets: deskLaw,
                minTier: deskLaw,
                makerRouting: OTC_MAKER_ROUTING_RESIDUAL,
                midFeed: OTC_MID_FEED_RESIDUAL,
              },
            };
          }
          return otc.deskStatus();
        },
        tradeRefusal,
      ),

      makers: router({
        list: mountRecord(
          TRADE_OTC_MAKERS_LIST,
          () => (otc ? otc.listMakers() : listOtcMakers(UNPUBLISHED_OTC_MAKER_DIRECTORY)),
          tradeRefusal,
        ),
        select: scopedProcedure('trade:read', { module: 'trade' })
          .input(inlineSchema22)
          .query(({ input }) =>
            guard(async () => {
              if (!otc) {
                return { makers: selectOtcMakers(UNPUBLISHED_OTC_MAKER_DIRECTORY, input.makerIds), selectCap: null };
              }
              return otc.selectMakers(input.makerIds);
            }),
          ),
      }),

      quote: scopedProcedure('trade:read', { module: 'trade' })
        .input(inlineSchema23)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.quote(ctx.principal, {
              side: input.side,
              baseAsset: input.baseAsset,
              quoteAsset: input.quoteAsset,
              qty: input.qty,
              makerId: input.makerId,
              makerIds: input.makerIds,
            });
          }),
        ),

      accept: mountRecord(
        TRADE_OTC_ACCEPT,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.accept(ctx.principal, {
              quoteId: input.quoteId,
              assertedPrice: input.assertedPrice,
            });
          }),
        tradeRefusal,
      ),

      settle: mountRecord(
        TRADE_OTC_SETTLE,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.settle(ctx.principal, { quoteId: input.quoteId });
          }),
        tradeRefusal,
      ),

      convertBounds: mountRecord(
        TRADE_OTC_CONVERT_BOUNDS,
        () => (otc ? otc.convertBoundsStatus() : { convert: null, oneClickBuy: null }),
        tradeRefusal,
      ),

      convertQuote: mountRecord(
        TRADE_OTC_CONVERT_QUOTE,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.convertQuote(ctx.principal, input);
          }),
        tradeRefusal,
      ),
    }),

    rfq: router({
      ...rfqHistoryProcedures(trade),
      quote: mountRecord(
        TRADE_RFQ_QUOTE,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.rfqQuote(ctx.principal, {
              side: input.side,
              baseAsset: input.baseAsset,
              quoteAsset: input.quoteAsset,
              qty: input.qty,
              makerId: input.makerId,
              makerIds: input.makerIds,
            });
          }),
        tradeRefusal,
      ),

      accept: mountRecord(
        TRADE_RFQ_ACCEPT,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.rfqAccept(ctx.principal, {
              quoteId: input.quoteId,
              assertedPrice: input.assertedPrice,
            });
          }),
        tradeRefusal,
      ),

      expire: mountRecord(
        TRADE_RFQ_EXPIRE,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.rfqExpire(ctx.principal, { quoteId: input.quoteId });
          }),
        tradeRefusal,
      ),

      get: mountRecord(
        TRADE_RFQ_GET,
        ({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.rfqGet(ctx.principal, input.quoteId);
          }),
        tradeRefusal,
      ),

      allocate: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema24)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.rfqAllocate(ctx.principal, { quoteId: input.quoteId });
          }),
        ),

      giveUp: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema25)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!otc) throw new OtcError('OTC desk not mounted', 'trade.otc_desk_law_blank');
            return otc.rfqGiveUp(ctx.principal, { quoteId: input.quoteId });
          }),
        ),
    }),

    algo: router({
      policy: mountRecord(TRADE_ALGO_POLICY, () => trade.algoPolicy(), tradeRefusal),
      ...algoDeskProcedures(trade),

      createTwap: mountRecord(
        TRADE_ALGO_CREATE_TWAP,
        ({ ctx, input }) =>
          guard(async () => {
            const parent = await trade.createTwap(ctx.principal, {
              symbol: input.symbol,
              side: input.side,
              totalQty: parseAmount(input.totalQty),
              durationMs: input.durationMs,
              sliceIntervalMs: input.sliceIntervalMs,
              limitPrice: input.limitPrice === undefined ? null : parseAmount(input.limitPrice),
              clientAlgoId: input.clientAlgoId,
              subAccountId: input.subAccountId,
              kind: input.kind ?? 'twap',
              participationBps: input.participationBps,
              povBasis: input.povBasis,
              randomSeed: input.randomSeed,
              triggerPrice: input.triggerPrice === undefined ? undefined : parseAmount(input.triggerPrice),
              chaseDistanceBps: input.chaseDistanceBps,
            });
            return presentAlgo(parent);
          }),
        tradeRefusal,
      ),

      get: mountRecord(
        TRADE_ALGO_GET,
        ({ ctx, input }) =>
          guard(async () => {
            const parent = await trade.getAlgo(ctx.principal, input.algoId);
            const progress = await trade.algoProgress(ctx.principal, input.algoId);
            const plan = await trade.algoPlan(ctx.principal, input.algoId);
            return {
              ...presentAlgo(parent),
              plannedSliceQtys: plan.map(formatAmount),
              ...presentAlgoDesk(parent, progress.filledQty),
              ...presentScheduleHonesty(parent, progress.scheduler),
            };
          }),
        tradeRefusal,
      ),

      previewTwapSizes: mountRecord(
        TRADE_ALGO_PREVIEW_TWAP_SIZES,
        ({ ctx, input }) =>
          guard(async () => {
            const slices = await trade.previewTwapSizes(ctx.principal, {
              symbol: input.symbol,
              totalQty: parseAmount(input.totalQty),
              durationMs: input.durationMs,
              sliceIntervalMs: input.sliceIntervalMs,
              randomSeed: input.randomSeed,
            });
            return { sliceQtys: slices.map(formatAmount) };
          }),
        tradeRefusal,
      ),

      result: mountRecord(
        TRADE_ALGO_RESULT,
        ({ ctx, input }) => guard(async () => trade.algoResult(ctx.principal, input.algoId)),
        tradeRefusal,
      ),

      progress: mountRecord(
        TRADE_ALGO_PROGRESS,
        ({ ctx, input }) => guard(async () => trade.algoProgress(ctx.principal, input.algoId)),
        tradeRefusal,
      ),

      pause: mountRecord(
        TRADE_ALGO_PAUSE,
        ({ ctx, input }) => guard(async () => presentAlgo(await trade.pauseAlgo(ctx.principal, input.algoId))),
        tradeRefusal,
      ),

      resume: mountRecord(
        TRADE_ALGO_RESUME,
        ({ ctx, input }) => guard(async () => presentAlgo(await trade.resumeAlgo(ctx.principal, input.algoId))),
        tradeRefusal,
      ),

      cancel: mountRecord(
        TRADE_ALGO_CANCEL,
        ({ ctx, input }) => guard(async () => presentAlgo(await trade.cancelAlgo(ctx.principal, input.algoId))),
        tradeRefusal,
      ),
    }),

    forex: router({
      settlementStatus: scopedProcedure('trade:read', { module: 'trade' }).query(() => forexSettlementStatus()),

      productStatus: scopedProcedure('trade:read', { module: 'trade' }).query(() => fxNamedDegrade()),

      assertProductionListing: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema26)
        .mutation(({ input }) =>
          guard(async () => {
            assertProductionUnsettledAssetClassListing(input);
            return { ok: true as const, refused: false as const };
          }),
        ),
    }),

    facts: router({
      coin: mountRecord(
        TRADE_COIN_FACTS,
        ({ input }) => asFactsTrpc(() => (facts?.coins ?? unsetCoinFacts).coin(input.asset)),
        tradeRefusal,
      ),
      headlines: mountRecord(
        TRADE_HEADLINES,
        ({ input }) => asFactsTrpc(() => (facts?.headlines ?? unsetHeadlines).headlines(input)),
        tradeRefusal,
      ),
      optionsVolume: mountRecord(
        TRADE_OPTIONS_DAY_VOLUME,
        ({ input }) => asFactsTrpc(() => (facts?.optionsVolume ?? unsetOptionsVolume).dayVolume(input.asset)),
        tradeRefusal,
      ),
      dayLines: mountRecord(TRADE_DAY_LINES, () => (facts?.dayLines ?? NO_DAY_LINES).answer(), tradeRefusal),
    }),

    options: router({
      policy: mountRecord(TRADE_OPTIONS_POLICY, () => describeOptionsPolicy(), tradeRefusal),
      ...optionsDeskProcedures(trade),
    }),

    copy: router({
      deskStatus: mountRecord(
        TRADE_COPY_DESK_STATUS,
        () => (copy ? copy.deskStatus() : presentCustomerCopyDesk(unmountedCopyDeskFacts())),
        tradeRefusal,
      ),

      opsStatus: scopedProcedure('admin:read')
        .output(copyOpsStatusOutput)
        .query(() => (copy ? copy.opsStatus() : presentCopyOpsStatus(unmountedCopyDeskFacts()))),

      follow: mountRecord(
        TRADE_COPY_FOLLOW,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              logRefusalSpec('trade.copy_jurisdiction_blank');
              throw new CopyError(COPY_JURISDICTION_RESIDUAL, 'trade.copy_jurisdiction_blank', COPY_JURISDICTION_RESIDUAL);
            }
            const { agentAccountId, ...rest } = input;
            return agentAccountId
              ? copy.startVenueFollow(ctx.principal, { ...rest, agentAccountId: agentAccountId.toLowerCase() })
              : copy.startFollow(ctx.principal, rest);
          }),
        tradeRefusal,
      ),

      amendFollow: mountRecord(
        TRADE_COPY_AMEND_FOLLOW,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Copy trading is unavailable', 'trade.copy_unavailable');
            return copy.amendFollow(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      checkVenueFollow: mountRecord(
        TRADE_COPY_CHECK_VENUE_FOLLOW,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              logRefusalSpec('trade.copy_jurisdiction_blank');
              throw new CopyError(COPY_JURISDICTION_RESIDUAL, 'trade.copy_jurisdiction_blank', COPY_JURISDICTION_RESIDUAL);
            }
            return copy.checkVenueFollow(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      unfollow: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema27)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.unfollow(ctx.principal, input);
          }),
        ),

      killFeeShare: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema28)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.killFeeShare(ctx.principal, input);
          }),
        ),

      grantSessionKey: mountRecord(
        TRADE_COPY_GRANT_SESSION_KEY,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.grantSessionKey(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      killSessionKey: mountRecord(
        TRADE_COPY_KILL_SESSION_KEY,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.killSessionKey(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      pause: mountRecord(
        TRADE_COPY_PAUSE,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.pause(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      stop: mountRecord(
        TRADE_COPY_STOP,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.stop(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      detach: mountRecord(
        TRADE_COPY_DETACH,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.detach(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      flatten: mountRecord(
        TRADE_COPY_FLATTEN,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.flatten(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      resume: mountRecord(
        TRADE_COPY_RESUME,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.resume(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      listLeaders: mountRecord(
        TRADE_COPY_LIST_LEADERS,
        ({ ctx, input }) =>
          guard(async () => {
            const query = input ?? {};
            refuseLeaderDirectoryRanking(query);
            publishedCopyPageLimit(query.limit, 'trade.copy_leaders_limit_unset', 'listLeaders');
            if (!copy) return { leaders: [], nextCursor: null };
            return copy.listLeaders(ctx.principal, query);
          }),
        tradeRefusal,
      ),

      leaderProfile: mountRecord(
        TRADE_COPY_LEADER_PROFILE,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Leader not found', 'trade.copy_leader_not_found');
            return copy.leaderProfile(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      leaderTrades: mountRecord(
        TRADE_COPY_LEADER_TRADES,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Leader not found', 'trade.copy_leader_not_found');
            return copy.leaderTrades(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      followPositions: mountRecord(
        TRADE_COPY_FOLLOW_POSITIONS,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Follow not found', 'trade.copy_not_following');
            return copy.followPositions(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      copiedPositions: mountRecord(
        TRADE_COPY_COPIED_POSITIONS,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Follow not found', 'trade.copy_not_following');
            return copy.copiedPositions(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      leadEarnings: mountRecord(
        TRADE_COPY_LEAD_EARNINGS,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('lead earnings are not mounted', 'trade.copy_unavailable');
            return copy.leadEarnings(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      myCopyFees: mountRecord(
        COPY_MY_COPY_FEES,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Copy trading is not available', 'trade.copy_unavailable');
            return copy.myCopyFees(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      leadLevel: mountRecord(
        TRADE_COPY_LEAD_LEVEL,
        ({ ctx }) =>
          guard(async () => {
            if (!copy) throw new CopyError('lead level is not mounted', 'trade.copy_unavailable');
            return copy.leadLevel(ctx.principal);
          }),
        tradeRefusal,
      ),

      setProfitShare: mountRecord(TRADE_COPY_SET_PROFIT_SHARE, () => guard(async () => refusePnlLinkedCopyFee()), tradeRefusal),

      setMaxRatio: mountRecord(TRADE_COPY_SET_MAX_RATIO, () => guard(async () => refusePnlLinkedCopyFee()), tradeRefusal),

      closeCopiedPosition: mountRecord(
        TRADE_COPY_CLOSE_COPIED_POSITION,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Follow not found', 'trade.copy_not_following');
            return copy.closePosition(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      skipLog: mountRecord(
        TRADE_COPY_SKIP_LOG,
        ({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Follow not found', 'trade.copy_not_following');
            return copy.skipLog(ctx.principal, input);
          }),
        tradeRefusal,
      ),

      followEvents: scopedProcedure('trade:read', { module: 'trade' })
        .input(inlineSchema29)
        .query(({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('Follow not found', 'trade.copy_not_following');
            return copy.followEvents(ctx.principal, input);
          }),
        ),

      applyToLead: mountRecord(
        TRADE_COPY_APPLY_TO_LEAD,
        ({ ctx, input }) => lead((desk) => desk.apply(ctx.principal, input)),
        tradeRefusal,
      ),

      leadEligibility: mountRecord(TRADE_COPY_LEAD_ELIGIBILITY, ({ ctx }) => lead((desk) => desk.eligibility(ctx.principal)), tradeRefusal),

      myLeadApplication: mountRecord(TRADE_COPY_MY_LEAD_APPLICATION, ({ ctx }) => lead((desk) => desk.mine(ctx.principal)), tradeRefusal),

      myLead: mountRecord(TRADE_COPY_MY_LEAD, ({ ctx }) => lead((desk) => desk.myLead(ctx.principal)), tradeRefusal),

      leadMissions: mountRecord(TRADE_COPY_LEAD_MISSIONS, ({ ctx }) => lead((desk) => desk.missions(ctx.principal)), tradeRefusal),

      leadTrades: mountRecord(TRADE_COPY_LEAD_TRADES, ({ ctx }) => lead((desk) => desk.trading.trades(ctx.principal)), tradeRefusal),

      leadCopiers: mountRecord(TRADE_COPY_LEAD_COPIERS, ({ ctx }) => lead((desk) => desk.trading.copiers(ctx.principal)), tradeRefusal),

      platformPauses: mountRecord(TRADE_COPY_PLATFORM_PAUSES, () => pauses((desk) => desk.publicPauses()), tradeRefusal),

      ops: router({
        pauses: router({
          desk: scopedProcedure('admin:read', { module: 'trade' }).query(({ ctx }) => pauses((desk) => desk.desk(ctx.principal))),
          request: scopedProcedure('admin:read', { module: 'trade' })
            .input(inlineSchema30)
            .query(({ ctx, input }) => pauses((desk) => desk.request(ctx.principal, input.requestId))),
          propose: scopedProcedure('admin:write', { module: 'trade' })
            .input(
              z
                .object({
                  requestId: z.string().uuid(),
                  op: z.enum(['pause', 'resume']),
                  scope: pauseScope,
                  approvalId: z.string().trim().min(1).max(128),
                })
                .strict(),
            )
            .mutation(({ ctx, input }) => pauses((desk) => desk.propose(ctx.principal, input))),
          confirm: scopedProcedure('admin:write', { module: 'trade' })
            .input(inlineSchema31)
            .mutation(({ ctx, input }) => pauses((desk) => desk.confirm(ctx.principal, input))),
        }),

        leadDesk: router({
          queue: scopedProcedure('admin:read', { module: 'trade' }).query(({ ctx }) => lead((desk) => desk.queue(ctx.principal))),
          leads: scopedProcedure('admin:read', { module: 'trade' }).query(({ ctx }) => lead((desk) => desk.leads(ctx.principal))),
          audit: scopedProcedure('admin:read', { module: 'trade' }).query(({ ctx }) => lead((desk) => desk.audit(ctx.principal))),
          setCriteria: scopedProcedure('admin:write', { module: 'trade' })
            .input(inlineSchema32)
            .mutation(({ ctx, input }) => lead((desk) => desk.setCriteria(ctx.principal, input))),
          propose: scopedProcedure('admin:write', { module: 'trade' })
            .input(inlineSchema33)
            .mutation(({ ctx, input }) => lead((desk) => desk.propose(ctx.principal, input))),
          approve: scopedProcedure('admin:write', { module: 'trade' })
            .input(inlineSchema34)
            .mutation(({ ctx, input }) => lead((desk) => desk.approve(ctx.principal, input))),
          reject: scopedProcedure('admin:write', { module: 'trade' })
            .input(inlineSchema35)
            .mutation(({ ctx, input }) => lead((desk) => desk.reject(ctx.principal, input))),
        }),

        settlements: router({
          list: scopedProcedure('admin:read', { module: 'trade' }).query(() =>
            guard(async () => {
              if (!copy) throw new CopyError('Copy trading is not available', 'trade.copy_unavailable');
              return copy.opsSettlements();
            }),
          ),
          reconcile: scopedProcedure('admin:read', { module: 'trade' })
            .input(inlineSchema36)
            .query(({ input }) =>
              guard(async () => {
                if (!copy) throw new CopyError('Copy trading is not available', 'trade.copy_unavailable');
                return copy.opsReconcileSettlements(input.window);
              }),
            ),
          follow: scopedProcedure('admin:read', { module: 'trade' })
            .input(inlineSchema37)
            .query(({ input }) =>
              guard(async () => {
                if (!copy) throw new CopyError('Copy trading is not available', 'trade.copy_unavailable');
                return copy.opsFollowAccounting(input.followId);
              }),
            ),
        }),

        upsertListing: scopedProcedure('admin:write', { module: 'trade' })
          .input(inlineSchema38)
          .mutation(({ ctx, input }) =>
            guard(async () => {
              if (!copy) throw new CopyError('Copy trading is not available', 'trade.copy_law_blank');
              return copy.upsertListing(ctx.principal, input);
            }),
          ),

        setLeaderState: scopedProcedure('admin:write', { module: 'trade' })
          .input(inlineSchema39)
          .mutation(({ ctx, input }) =>
            guard(async () => {
              if (!copy) throw new CopyError('Copy trading is not available', 'trade.copy_law_blank');
              return copy.setLeaderState(ctx.principal, input);
            }),
          ),
      }),

      listMyFollows: mountRecord(
        TRADE_COPY_LIST_MY_FOLLOWS,
        ({ ctx, input }) =>
          guard(async () => {
            const limit = publishedListMyFollowsLimit(input?.limit);
            if (!copy) return [];
            return copy.listMyFollows(ctx.principal, limit);
          }),
        tradeRefusal,
      ),

      closeFollowsInClosedRegions: scopedProcedure('trade:write', { module: 'trade' }).mutation(() =>
        guard(async () => {
          if (!copy) {
            return { scanned: 0, closed: 0, alreadyClosed: 0, stillOpen: 0, flattenInvented: false as const };
          }
          return copy.closeFollowsInClosedRegions();
        }),
      ),

      planMirror: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema40)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('Follow not found', 'trade.copy_not_following');
            }
            return copy.planMirrorForFollow(ctx.principal, input);
          }),
        ),

      placeMirror: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema41)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              throw new CopyError('copy.placeMirror is refuse-closed until TRADE_COPY_PLACE_MIRROR is on', 'trade.copy_place_disabled');
            }
            return copy.placeMirrorForFollow(ctx.principal, input);
          }),
        ),

      settleFeeShare: scopedProcedure('trade:write', { module: 'trade' })
        .input(inlineSchema42)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            if (!copy) {
              logRefusalSpec('trade.copy_fee_share_blank');
              throw new CopyError(COPY_FEE_SHARE_RESIDUAL, 'trade.copy_fee_share_blank', COPY_FEE_SHARE_RESIDUAL);
            }
            return copy.settleFeeShare(ctx.principal, input);
          }),
        ),

      result: scopedProcedure('trade:read', { module: 'trade' })
        .input(inlineSchema43)
        .output(copyResultOutput)
        .query(({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('copy result is not mounted', 'trade.copy_unavailable');
            return copy.result(ctx.principal, input.followId);
          }),
        ),

      mirrorTrail: scopedProcedure('trade:read', { module: 'trade' })
        .input(inlineSchema44)
        .output(copyTrailOutput)
        .query(({ ctx, input }) =>
          guard(async () => {
            if (!copy) throw new CopyError('copy trail is not mounted', 'trade.copy_unavailable');
            return copy.mirrorTrail(ctx.principal, input);
          }),
        ),
    }),

    scale: scaleProcedures(trade),
  });
}

export type TradeRouter = ReturnType<typeof createTradeRouter>;
