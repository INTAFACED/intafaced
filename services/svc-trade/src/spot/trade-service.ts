import type { Queryable } from '@intafaced/db';
import { NO_PAUSES, botOrdersHalted, type PauseSnapshot } from '../copy/platform-pauses.js';
import type { Sql } from 'postgres';
import { TradingControlError, type TradingAdmissionPort, type TradingOperationKind } from '../controls/trading-controls.js';
import type { BotVerificationPolicy } from '../algo/bots-verification.js';
import type { Timeframe } from '@intafaced/exchange-contract';
import type { EventBus } from '@intafaced/events';
import { requireScope, type Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, refusedWith, type Amount } from '@intafaced/ledger-client';
import type { TradeLedger } from '../trade-ledger.js';
import { queryTakerVolumeFromFills } from './candles.js';
import { listAlgoParents, type AlgoListQuery } from '../algo/algo-list.js';
import { type AlgoResult } from '../algo/algo-result.js';
import { type AlgoSchedulerView } from '../algo/scheduler-heartbeat.js';
import { describeAlgoPolicy, type AlgoPolicySummary } from '../algo/algo-policy.js';
import type { OptionQuoteSource } from './options-outside-quotes.js';
import { listOptionsCatalogue, type OptionsCatalogueQuery } from './options-catalogue.js';
import type { OptionTestQuotes } from './options-test-quotes.js';
import {
  NO_PAPER_OPTION_MARKS,
  PaperOptionsBook,
  type PaperOptionMarkSource,
  type PaperOptionPosition,
  type PaperOptionsAccount,
} from './paper-options.js';
import {
  optionsExercises as optionsExercisesDoor,
  optionsMarginPreview as optionsMarginPreviewDoor,
  optionsPositions as optionsPositionsDoor,
} from './options-doors.js';
import { exportRfqHistory, listRfqHistory, type RfqListQuery } from '../otc/rfq-history.js';
import { listRfqBoard } from '../otc/rfq-board.js';
import { cancelScaleGroup, createScaleGroup, getScaleGroup, type ScaleCreateInput } from './scale-group.js';
import { appendOrderEvent, listAlgoReports, parentIdFromClientOrder, type OrderEventKind } from '../orders/order-events.js';
import { UNPUBLISHED_FEE_SCHEDULE, type OwnerFeeSchedule } from './fee-schedule.js';
import { feeScheduleAt as feeScheduleAtStore } from './fee-schedule-store.js';
import { feeTierAt as feeTierAtStore } from './fee-tier-store.js';
import { operatorSlippageCapBps, type Touch } from '../admin/risk.js';
import { type HoldRead, type HoldUnknownAlert, type HoldUnknownSweepResult } from './hold-outcome.js';
import { toMarket, toOrder, type OrderRow } from './rows.js';
import { loadListedMarketRows, loadMarketBySymbol } from '../futures/futures-reads.js';
import type { RankPerksSource } from './rank-perks.js';
import { UNWIRED_IFC_DISCOUNT, type IfcDiscountSource } from './fee-ifc.js';
import { NoopAffiliateAccrue, type AffiliateAccruePort } from './affiliate-accrue.js';
import { NoopAffiliatePayout, type AffiliatePayoutPort } from './affiliate-payout.js';
import { NoSubAccounts, type SubAccountOwnershipSource } from './sub-account-ownership.js';
import { type EmailProofSource } from './email-proof.js';
import {
  MATCHING_RESTING_ORDERS_PAGE,
  MatchingUnavailableError,
  type EngineCancellation,
  type EngineFill,
  type EngineSubmitRequest,
  type EngineSubmitResult,
  type MatchingClient,
} from './matching-client.js';
import { type ConvertTradeWire } from '../convert/quote.js';
import { checkMaxOpenOrders, checkMaxOrder, resolveAdmissionLimits, resolveOpenOrdersCap } from '../futures/pretrade-limits.js';
import { SqlConvertQuoteStore, type ConvertQuoteStore } from '../convert/quote-store.js';
import { exportConvertHistory, listConvertHistory, readConvertStatus, type ConvertListQuery } from '../convert/convert-history.js';
import { type AuthAttribution } from './auth-attribution.js';
import {
  SqlTwapParentStore,
  TwapEngine,
  type AlgoProgressView,
  type AlgoQuotedMark,
  type TwapParent,
  type TwapParentStore,
} from '../algo/index.js';
import { DEFAULT_ALGO_MARK_POLICY, type AlgoMarkPolicy } from '../algo/mark-gate.js';
import type { PovBasis } from '../algo/types.js';
import { assertSmallestSliceTradable } from '../algo/create-gate.js';
import { assertQty, assertSpotSurface, assertTradable } from './risk.js';
import type { TwapParentRecord } from '../algo/parent-store.js';
import { hydrateAlgoIfMissing, persistAlgoMutation } from '../algo/hydrate-on-mutate.js';
import type { MarketLifecyclePort } from '../market-lifecycle.js';
import type { QuotedMarkSource } from '../futures/liquidation-tick.js';
import { createLifecycleAdmissionProof, type LifecycleAdmissionProof } from '../lifecycle-proof.js';
import {
  TradeError,
  type FillRecord,
  type Market,
  type MarketKind,
  type OrderAmendment,
  type OrderRecord,
  type OrderSide,
  type OrderStatus,
  type AmendOrderOutcome,
  type AmendOutcomeCode,
  type AmendPriority,
  type ReplaceOrderOutcome,
  type ReplaceOutcomeCode,
  type OrderType,
  type RecoveryReason,
  type PublicTapePrint,
  type ReconcileResult,
  type TimeInForce,
  type TradeErrorCode,
} from './types.js';
import * as listings from './trade-service/listings.js';
import * as convert from './trade-service/convert.js';
import { convertPairs, convertRoute, type ConvertPairs, type ConvertRoute } from '../convert/pairs.js';
import * as limitConvert from './trade-service/limit-convert.js';
import * as orderPlace from './trade-service/order-place.js';
import * as orderChange from './trade-service/order-change.js';
import * as fillFlow from './trade-service/fills.js';
import * as holds from './trade-service/holds.js';
import * as fillBooking from './trade-service/fill-booking.js';
import * as events from './trade-service/events.js';
import * as reads from './trade-service/reads.js';
import * as reconcile from './trade-service/reconcile.js';
import { settlementOrderId } from './oco-legs.js';
import * as twap from './trade-service/algo.js';
import * as buyback from './trade-service/buyback.js';
import { orderIdFor } from './ids.js';

export {
  assertSamePlaceCommand,
  fillsProveNoFill,
  publishedFillsMineLimit,
  publishedOpenOrdersLimit,
  OrderHistoryLimitUnsetError,
  OpenOrdersLimitUnsetError,
  FillsMineLimitUnsetError,
  replacementClientOrderId,
} from './trade-service/internal.js';

export interface TradeServiceOptions {
  accountAdmission?: TradingAdmissionPort;
  marketLifecycle?: MarketLifecyclePort;
  spotEnabled?: boolean;
  futuresEnabled?: boolean;
  futuresTestSeed?: boolean;
  optionsSettlementAssetLaw?: string;
  optionsTestQuotes?: OptionTestQuotes;
  optionsQuoteSource?: OptionQuoteSource | null;
  paperOptionsStartBalance?: Amount | null;
  paperOptionMarks?: PaperOptionMarkSource;
  optionsSettlementFixing?: string;
  futuresSettlementFixing?: string;
  futuresSettleAssets?: readonly string[];
  seedPlaceEnabled?: boolean;
  marketSlippageCapBps?: number | null;
  algoMarkPolicy?: AlgoMarkPolicy;
  botVerification?: BotVerificationPolicy;
  trailingMarkSource?: QuotedMarkSource;
  feeSchedule?: OwnerFeeSchedule;
  convertEnabled?: boolean;
  convertLimitSweepMs?: number | null;
  standingInstructionsEnabled?: boolean;
  convertSpreadBps?: number | null;
  convertQuoteTtlMs?: number | null;
  convertStore?: ConvertQuoteStore;
  algoEnabled?: boolean;
  algoJobsEnabled?: boolean;
  algoJobsIntervalMs?: number | null;
  now?: () => Date;
  subAccounts?: SubAccountOwnershipSource;
  emailProof?: EmailProofSource;
  allowUnpublishedPairRules?: boolean;
  algoStore?: TwapParentStore;
  affiliateAccrue?: AffiliateAccruePort;

  affiliatePayout?: AffiliatePayoutPort;

  onCopyMirrorFill?: (notice: { orderId: string; fillId: string; side: 'buy' | 'sell'; price: Amount; qty: Amount }) => Promise<void>;
  onHoldUnknownAlert?: (alert: HoldUnknownAlert) => void;
  holdUnknownTakerMaxAgeMs?: number;
  ifcDiscount?: IfcDiscountSource;
}

export interface ConvertQuoteRequest {
  symbol?: string;
  marketId?: string;
  side: OrderSide;
  qty?: Amount;
  quoteQty?: Amount;
}

export interface ConvertExecuteRequest {
  quoteId: string;
  clientConvertId?: string;
  symbol?: string;
  marketId?: string;
  side?: OrderSide;
  qty?: Amount;
  maxAvgPrice?: Amount | null;
}

export interface PlaceOrderInput {
  symbol?: string;
  marketId?: string;
  side: OrderSide;
  type: string;
  qty: Amount;
  price?: Amount | null;
  tif?: TimeInForce;
  clientOrderId?: string;
  subAccountId?: string;
  tag?: string;
  maxProtectionPrice?: Amount | null;
  minProtectionPrice?: Amount | null;
  seeded?: boolean;
  feeCurrency?: string;
  positionClose?: boolean;
  replacementOf?: string;
  replacementRequestHash?: string;
}

export interface AmendOrderInput {
  readonly qty: Amount;
  readonly price?: Amount | null;
  readonly side?: OrderSide;
  readonly type?: string;
  readonly tif?: TimeInForce;
  readonly marketId?: string;
  readonly symbol?: string;
  readonly expectedRemaining?: Amount;
  readonly expectedVersion?: number;
}

export interface ListMarketInput {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  tickSize: Amount;
  lotSize: Amount;
  minQty: Amount;
  maxQty?: Amount | null;
  minNotional: Amount;
  makerBps: number;
  takerBps: number;
  status?: Market['status'];
  assetClass?: Market['assetClass'];
  schedule?: Market['schedule'];
  displayName?: string;
  paper?: boolean;
  kind?: MarketKind;
  optionType?: 'call' | 'put' | null;
  optionStyle?: 'european' | null;
  optionStrike?: Amount | null;
  optionExpiryAt?: Date | null;
  futuresContractStyle?: 'perpetual' | 'dated' | null;
  futuresExpiryAt?: Date | null;
  futuresFamily?: 'linear' | 'inverse' | null;
  futuresSettleAsset?: string | null;
}

export const TRADE_MARKETS_LIMIT_UNSET = 'trade.markets_limit_unset' as const;
export const MARKETS_LIMIT_MAX = 500;

export class MarketsLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_MARKETS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'MarketsLimitUnsetError';
  }
}

function publishedMarketsLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > MARKETS_LIMIT_MAX) {
    throw new MarketsLimitUnsetError('markets list limit is unset — refuse to invent 50', TRADE_MARKETS_LIMIT_UNSET);
  }
  return value;
}

export type TradeServiceInternal = { [K in keyof TradeService]: TradeService[K] } & {
  accountAdmission: TradeService['accountAdmission'];
  spotEnabled: TradeService['spotEnabled'];
  futuresEnabled: TradeService['futuresEnabled'];
  optionsSettlementAssetLaw: TradeService['optionsSettlementAssetLaw'];
  paperOptions: TradeService['paperOptions'];
  optionsSettlementFixing: TradeService['optionsSettlementFixing'];
  futuresSettlementFixing: TradeService['futuresSettlementFixing'];
  futuresSettleAssets: TradeService['futuresSettleAssets'];
  seedPlaceEnabled: TradeService['seedPlaceEnabled'];
  slippageCapBps: TradeService['slippageCapBps'];
  botVerification: TradeService['botVerification'];
  algoMarkPolicy: TradeService['algoMarkPolicy'];
  convertEnabled: TradeService['convertEnabled'];
  convertLimitSweepMs: TradeService['convertLimitSweepMs'];
  convertSpreadBps: TradeService['convertSpreadBps'];
  convertQuoteTtlMs: TradeService['convertQuoteTtlMs'];
  convertStore: TradeService['convertStore'];
  algoEnabled: TradeService['algoEnabled'];
  algoJobsEnabled: TradeService['algoJobsEnabled'];
  algoJobsIntervalMs: TradeService['algoJobsIntervalMs'];
  now: TradeService['now'];
  subAccounts: TradeService['subAccounts'];
  emailProof: TradeService['emailProof'];
  allowUnpublishedPairRules: TradeService['allowUnpublishedPairRules'];
  algo: TradeService['algo'];
  algoStore: TradeService['algoStore'];
  affiliateAccrue: TradeService['affiliateAccrue'];
  affiliatePayout: TradeService['affiliatePayout'];
  onCopyMirrorFill: TradeService['onCopyMirrorFill'];
  onHoldUnknownAlert: TradeService['onHoldUnknownAlert'];
  holdUnknownTakerMaxAgeMs: TradeService['holdUnknownTakerMaxAgeMs'];
  ifcDiscount: TradeService['ifcDiscount'];
  sql: TradeService['sql'];
  ledger: TradeService['ledger'];
  matching: TradeService['matching'];
  perks: TradeService['perks'];
  bus: TradeService['bus'];
  assertLifecycleAction: TradeService['assertLifecycleAction'];
  algoPrincipals: TradeService['algoPrincipals'];
  requireStandingInstructions: TradeService['requireStandingInstructions'];
  convertExecuteFor: TradeService['convertExecuteFor'];
  buildConvertQuote: TradeService['buildConvertQuote'];
  placeOrderInner: TradeService['placeOrderInner'];
  recordedFillSequence: TradeService['recordedFillSequence'];
  refuseRestartedEngineSequence: TradeService['refuseRestartedEngineSequence'];
  executeAdmittedOrder: TradeService['executeAdmittedOrder'];
  placePaperOrderIsolated: TradeService['placePaperOrderIsolated'];
  amendOutcome: TradeService['amendOutcome'];
  applyNativeAmendHold: TradeService['applyNativeAmendHold'];
  replaceOutcome: TradeService['replaceOutcome'];
  applySubmitResult: TradeService['applySubmitResult'];
  settleOutcome: TradeService['settleOutcome'];
  finalizeOcoWhenNoLegLive: TradeService['finalizeOcoWhenNoLegLive'];
  insertFillLeg: TradeService['insertFillLeg'];
  settleFill: TradeService['settleFill'];
  notifyAffiliateAccrue: TradeService['notifyAffiliateAccrue'];
  notifyCopyMirrorFill: TradeService['notifyCopyMirrorFill'];
  notifyAffiliatePayout: TradeService['notifyAffiliatePayout'];
  assertOwnerFeeSchedulePublished: TradeService['assertOwnerFeeSchedulePublished'];
  feeScheduleAt: TradeService['feeScheduleAt'];
  ratesForFill: TradeService['ratesForFill'];
  ratesForSchedule: TradeService['ratesForSchedule'];
  assertFillFeesPostable: TradeService['assertFillFeesPostable'];
  fillEvidence: TradeService['fillEvidence'];
  remainingHold: TradeService['remainingHold'];
  finalize: TradeService['finalize'];
  holdUnknownWaitSeconds: TradeService['holdUnknownWaitSeconds'];
  deleteAbsentHoldUnknownPastBound: TradeService['deleteAbsentHoldUnknownPastBound'];
  cancelAbsentHoldUnknownPastBound: TradeService['cancelAbsentHoldUnknownPastBound'];
  orderIsTaker: TradeService['orderIsTaker'];
  takerOlderThanCap: TradeService['takerOlderThanCap'];
  holdUnknownSubmitRefusal: TradeService['holdUnknownSubmitRefusal'];
  rejectBookedHoldUnknown: TradeService['rejectBookedHoldUnknown'];
  submitBookedHoldUnknown: TradeService['submitBookedHoldUnknown'];
  repostAbsentHold: TradeService['repostAbsentHold'];
  noteHoldUnknown: TradeService['noteHoldUnknown'];
  readHoldByKey: TradeService['readHoldByKey'];
  openAndSubmit: TradeService['openAndSubmit'];
  resumeHoldUnknown: TradeService['resumeHoldUnknown'];
  markRecoveryRequired: TradeService['markRecoveryRequired'];
  finalizeIfComplete: TradeService['finalizeIfComplete'];
  settleFillEvent: TradeService['settleFillEvent'];
  publishXp: TradeService['publishXp'];
  publishOrderUpdated: TradeService['publishOrderUpdated'];
  replayStoredAlgo: TradeService['replayStoredAlgo'];
  installAlgoPlaceGrant: TradeService['installAlgoPlaceGrant'];
  requireMarket: TradeService['requireMarket'];
  assertOwnerOrderLimit: TradeService['assertOwnerOrderLimit'];
  assertOpenOrdersCap: TradeService['assertOpenOrdersCap'];
  isPendingBracketExit: TradeService['isPendingBracketExit'];
  slippageCap: TradeService['slippageCap'];
  bestAsk: TradeService['bestAsk'];
  touch: TradeService['touch'];
  bestBid: TradeService['bestBid'];
  toEngineRequest: TradeService['toEngineRequest'];
  noteOrderEvent: TradeService['noteOrderEvent'];
  notePartialIfOpen: TradeService['notePartialIfOpen'];
  refreshFilledQty: TradeService['refreshFilledQty'];
};

export class TradeService {
  private get internal(): TradeServiceInternal {
    return this as unknown as TradeServiceInternal;
  }

  private readonly accountAdmission: TradingAdmissionPort | undefined;
  private readonly marketLifecycle?: MarketLifecyclePort;
  protected readonly trailingMarkSource?: QuotedMarkSource;
  private readonly spotEnabled: boolean;
  private readonly futuresEnabled: boolean;
  private readonly futuresTestSeed: boolean;
  private readonly optionsSettlementAssetLaw: string;
  private readonly optionsTestQuotes: OptionTestQuotes | undefined;
  private readonly optionsQuoteSource: OptionQuoteSource | null;
  private readonly paperOptions: PaperOptionsBook;
  private readonly optionsSettlementFixing: string;
  private readonly futuresSettlementFixing: string;
  private readonly futuresSettleAssets: readonly string[];
  private readonly seedPlaceEnabled: boolean;
  private readonly slippageCapBps: number | null;
  private readonly botVerification: BotVerificationPolicy;
  private readonly algoMarkPolicy: AlgoMarkPolicy;
  private readonly feeSchedule: OwnerFeeSchedule;
  private readonly convertEnabled: boolean;
  private readonly convertLimitSweepMs: number | null;
  private readonly standingInstructionsEnabled: boolean;
  private readonly convertSpreadBps: number | null;
  private readonly convertQuoteTtlMs: number | null;
  private readonly convertStore: ConvertQuoteStore;
  private readonly algoEnabled: boolean;
  private readonly algoJobsEnabled: boolean;
  private readonly algoJobsIntervalMs: number | null;
  private readonly now: () => Date;
  private readonly subAccounts: SubAccountOwnershipSource;
  private readonly emailProof: EmailProofSource | undefined;
  private readonly allowUnpublishedPairRules: boolean;
  private readonly algo: TwapEngine;
  private readonly algoStore: TwapParentStore;
  private readonly affiliateAccrue: AffiliateAccruePort;
  private readonly affiliatePayout: AffiliatePayoutPort;
  private readPlatformPauses: () => Promise<PauseSnapshot> = async () => NO_PAUSES;
  private onCopyMirrorFill?: (notice: {
    orderId: string;
    fillId: string;
    side: 'buy' | 'sell';
    price: Amount;
    qty: Amount;
  }) => Promise<void>;
  private readonly onHoldUnknownAlert?: (alert: HoldUnknownAlert) => void;
  private readonly holdUnknownTakerMaxAgeMs: number;
  private readonly ifcDiscount: IfcDiscountSource;

  constructor(
    private readonly sql: Sql,
    private readonly ledger: TradeLedger,
    private readonly matching: MatchingClient,
    private readonly perks: RankPerksSource,
    private readonly bus: EventBus,
    options: TradeServiceOptions = {},
  ) {
    this.accountAdmission = options.accountAdmission;
    this.marketLifecycle = options.marketLifecycle;
    this.spotEnabled = options.spotEnabled ?? true;
    this.futuresEnabled = options.futuresEnabled ?? false;
    this.futuresTestSeed = options.futuresTestSeed === true;
    this.optionsSettlementAssetLaw = options.optionsSettlementAssetLaw ?? '';
    this.optionsTestQuotes = options.optionsTestQuotes;
    this.optionsQuoteSource = options.optionsQuoteSource ?? null;
    this.paperOptions = new PaperOptionsBook(sql, {
      startBalance: options.paperOptionsStartBalance ?? null,
      quotes: options.optionsTestQuotes ?? new Map(),
      outside: options.optionsQuoteSource ?? null,
      marks: options.paperOptionMarks ?? NO_PAPER_OPTION_MARKS,
    });
    this.optionsSettlementFixing = options.optionsSettlementFixing ?? '';
    this.futuresSettlementFixing = options.futuresSettlementFixing ?? '';
    this.futuresSettleAssets = options.futuresSettleAssets ?? [];
    this.seedPlaceEnabled = options.seedPlaceEnabled ?? false;
    this.slippageCapBps = options.marketSlippageCapBps ?? null;
    this.algoMarkPolicy = options.algoMarkPolicy ?? DEFAULT_ALGO_MARK_POLICY;
    this.botVerification = options.botVerification ?? { mode: 'required', level: null };
    this.trailingMarkSource = options.trailingMarkSource;
    this.feeSchedule = options.feeSchedule ?? UNPUBLISHED_FEE_SCHEDULE;
    this.convertEnabled = options.convertEnabled ?? true;
    this.convertLimitSweepMs = options.convertLimitSweepMs ?? null;
    this.standingInstructionsEnabled = options.standingInstructionsEnabled ?? false;
    this.convertSpreadBps = options.convertSpreadBps ?? null;
    this.convertQuoteTtlMs = options.convertQuoteTtlMs ?? null;
    this.convertStore = options.convertStore ?? new SqlConvertQuoteStore(sql);
    this.algoEnabled = options.algoEnabled ?? true;
    this.algoJobsEnabled = options.algoJobsEnabled === true;
    this.algoJobsIntervalMs = options.algoJobsIntervalMs ?? null;
    this.now = options.now ?? (() => new Date());
    this.subAccounts = options.subAccounts ?? new NoSubAccounts();
    this.emailProof = options.emailProof;
    this.allowUnpublishedPairRules = options.allowUnpublishedPairRules === true;
    this.algoStore = options.algoStore ?? new SqlTwapParentStore(sql);
    this.affiliateAccrue = options.affiliateAccrue ?? new NoopAffiliateAccrue();
    this.affiliatePayout = options.affiliatePayout ?? new NoopAffiliatePayout();
    this.onCopyMirrorFill = options.onCopyMirrorFill;
    this.onHoldUnknownAlert = options.onHoldUnknownAlert;
    this.ifcDiscount = options.ifcDiscount ?? UNWIRED_IFC_DISCOUNT;
    const takerMaxAge = options.holdUnknownTakerMaxAgeMs ?? 30_000;
    this.holdUnknownTakerMaxAgeMs = Number.isInteger(takerMaxAge) && takerMaxAge >= 1_000 && takerMaxAge <= 600_000 ? takerMaxAge : 30_000;
    this.algo = new TwapEngine(
      {
        now: () => this.now(),
        randomId: () => crypto.randomUUID(),
        platformHalted: async (parent) => botOrdersHalted(await this.platformPauses(), parent.symbol, parent.marketId),
        placeChild: async (req) => {
          const parent = this.algo.get(req.parentId);
          if (!parent) throw new TradeError(`algo ${req.parentId} not found`, 'trade.algo_not_found');
          const principal = this.algoPrincipals.get(parent.userId);
          if (!principal) {
            throw new TradeError(
              "this schedule has no durable place grant — refusing to place on the caller's behalf",
              'trade.algo_principal_unavailable',
            );
          }
          try {
            const order = await this.placeOrderInner(
              principal,
              {
                symbol: req.symbol,
                marketId: req.marketId,
                side: req.side,
                type: req.limitPrice === null ? 'market' : 'limit',
                qty: req.qty,
                price: req.limitPrice,
                tif: req.limitPrice === null ? 'IOC' : 'GTC',
                clientOrderId: req.clientOrderId,
                subAccountId: req.subAccountId ?? undefined,
              },
              'algo.child',
              `algo:${parent.id}`,
            );
            return { orderId: order.id };
          } catch (err) {
            if (refusedWith(err, ['ledger.insufficient_funds']) && err instanceof Error) {
              throw new TradeError(err.message, 'trade.algo_insufficient_balance');
            }
            throw err;
          }
        },
        cancelChild: async (orderId) => {
          const row = await this.sql<OrderRow[]>`SELECT * FROM trade.orders WHERE id = ${orderId} LIMIT 1`;
          if (!row[0]) return;
          if (
            row[0].status !== 'open' &&
            row[0].status !== 'pending' &&
            row[0].status !== 'recovery_required' &&
            row[0].status !== 'hold_unknown'
          )
            return;
          const principal = this.algoPrincipals.get(row[0].user_id);
          if (!principal) {
            throw new TradeError(
              `cannot cancel open algo child ${orderId} without the caller's principal — install principal on cancelAlgo before engine.cancel (never mint from userId)`,
              'trade.algo_principal_unavailable',
            );
          }
          await this.cancelOrder(principal, orderId);
        },
        bestOpposingPrice: async (marketId, side) => {
          const depth = await this.matching.depth(marketId, 1);
          const level = side === 'buy' ? depth.asks[0] : depth.bids[0];
          return level ? parseAmount(level[0]) : null;
        },
        recordArrivalMark: (parentId, mark) => this.algoStore.recordArrivalMark(parentId, mark.price, mark.asOf),
        markFor: async (marketId): Promise<AlgoQuotedMark | null> => {
          const depth = await this.matching.depth(marketId, 1);
          const bid = depth.bids[0] ? parseAmount(depth.bids[0][0]) : null;
          const ask = depth.asks[0] ? parseAmount(depth.asks[0][0]) : null;
          if (bid === null || ask === null || bid <= 0n || ask <= 0n) return null;
          return {
            marketId,
            price: (bid + ask) / 2n,
            asOf: this.now(),
            quality: 'mid',
          };
        },
        intervalTakerVolume: async (marketId, from, to) => queryTakerVolumeFromFills(this.sql, { marketId, from, to }),
        oppositeBookQty: async (marketId, side, limitPrice) => {
          const depth = await this.matching.depth(marketId, twap.OPPOSITE_BOOK_LEVELS);
          return twap.sideQty(side === 'buy' ? depth.asks : depth.bids, side, limitPrice);
        },
        chaseChildState: (orderIds) => twap.chaseChildState(this.sql, orderIds),
        chaseChildByClientOrderId: async (parent, clientOrderId) => {
          const order = await this.findOrder(orderIdFor(parent.userId, parent.marketId, clientOrderId));
          return order ? { orderId: order.id, qty: order.qty, price: order.price, placedAt: order.createdAt } : null;
        },
      },
      {
        onChange: (parent, plan) => this.algoStore.save({ parent, plan }),
        markPolicy: this.algoMarkPolicy,
      },
    );
  }

  async marketLifecycleSnapshot(market: Market) {
    return (await this.marketLifecycle?.snapshot(market)) ?? null;
  }

  async placeLifecycleProofForMarket(marketId: string): Promise<LifecycleAdmissionProof> {
    const market = await this.marketById(marketId);
    if (!market) throw new TradeError(`market ${marketId} not found`, 'trade.market_not_found');
    return this.assertLifecycleAction(market, 'PLACE');
  }

  private async assertLifecycleAction(
    market: Market,
    action: 'PLACE' | 'PLACE_POST_ONLY' | 'AMEND',
    orderType?: string,
  ): Promise<LifecycleAdmissionProof> {
    if (!this.marketLifecycle) {
      throw new TradeError('market lifecycle authority is not configured', 'trade.lifecycle_authority_unavailable');
    }
    const snapshot = await this.marketLifecycle.snapshot(market, { now: this.now().toISOString() });
    const decision = this.marketLifecycle.admit(snapshot, action);
    if (decision.decision === 'ELIGIBLE') {
      if (snapshot.state === 'LIMIT_ONLY' && orderType === 'market') {
        throw new TradeError(`market ${market.symbol} is limit-only: market orders are refused`, 'trade.mode_limit_only');
      }
      try {
        return createLifecycleAdmissionProof(snapshot, decision, action);
      } catch {
        throw new TradeError(`market ${market.symbol} lifecycle proof does not match ${action}`, 'trade.lifecycle_proof_mismatch');
      }
    }
    const knownCodes = new Set<TradeErrorCode>([
      'trade.market_halted',
      'trade.market_suspended',
      'trade.lifecycle_authority_unavailable',
      'trade.lifecycle_dossier_required',
      'trade.lifecycle_dossier_invalid',
      'trade.lifecycle_readiness_socket',
      'trade.lifecycle_transition_partial',
      'trade.lifecycle_transition_unknown',
      'trade.lifecycle_recovery_required',
      'trade.product_disabled',
      'trade.matching_market_missing',
      'trade.matching_unavailable',
      'trade.lifecycle_wrong_market',
      'trade.market_status_unknown',
      'trade.lifecycle_authority_stale',
      'trade.market_closed',
      'trade.unknown_schedule',
      'trade.mode_cancel_only',
      'trade.mode_post_only',
    ]);
    const code = knownCodes.has(decision.reasonCode as TradeErrorCode)
      ? (decision.reasonCode as TradeErrorCode)
      : 'trade.lifecycle_authority_unavailable';
    throw new TradeError(`market ${market.symbol} lifecycle refuses ${action}: ${decision.reasonCode ?? snapshot.state}`, code);
  }

  private readonly algoPrincipals = new Map<string, Principal>();

  async admitAccountOperation(
    principal: Principal,
    kind: TradingOperationKind,
    businessId: string,
    payload: unknown,
    parentBusinessId?: string,
    subAccountId?: string,
  ) {
    if (!this.accountAdmission) throw new TradingControlError('authority.unavailable');
    const parent = parentBusinessId ? await this.accountAdmission.original(principal.userId, parentBusinessId) : null;
    if (parentBusinessId && (!parent?.admission || !parent.grantId)) throw new TradingControlError('auth.credential_denied');
    return this.accountAdmission.admit(
      principal,
      kind,
      businessId,
      payload,
      parentBusinessId && parent?.grantId ? { parentBusinessId, parentGrantId: parent.grantId } : undefined,
      subAccountId,
    );
  }

  async admitNativeQtyIncrease(principal: Principal, businessId: string, payload: Record<string, unknown>) {
    if (!this.accountAdmission) throw new TradingControlError('authority.unavailable');
    const original = await this.accountAdmission.original(principal.userId, businessId);
    if (!original) return this.admitAccountOperation(principal, 'order.increase', businessId, payload);
    const frozen = original.payload as Record<string, unknown>;
    if (
      !frozen ||
      ['orderId', 'expectedVersion', 'qty', 'newHold', 'holdAsset'].some((key) => frozen[key] !== payload[key]) ||
      (payload.extra !== '0' && (frozen.extra !== payload.extra || frozen.holdAmount !== payload.holdAmount))
    )
      throw new TradingControlError('operation.conflict');
    return this.admitAccountOperation(principal, 'order.increase', businessId, frozen);
  }

  async placeCopyMirror(principal: Principal, input: PlaceOrderInput, followId: string): Promise<OrderRecord> {
    return this.placeOrderInner(principal, input, 'copy.mirror', `copy.follow:${followId}`);
  }

  async placeGridLevel(principal: Principal, input: PlaceOrderInput, botId: string): Promise<OrderRecord> {
    return this.placeOrderInner(principal, input, 'algo.child', `grid:${botId}`);
  }

  async recoverAdmittedOrder(userId: string, orderId: string): Promise<OrderRecord | null> {
    const existing = await this.findOrder(orderId);
    if (existing) return existing.userId === userId ? existing : null;
    if (!this.accountAdmission) throw new TradingControlError('authority.unavailable');
    const original = await this.accountAdmission.resolve(userId, `order:${orderId}`);
    if (!original) return null;
    return this.executeAdmittedOrder(original.payload as Record<string, unknown>);
  }

  async listMarket(input: ListMarketInput): Promise<Market> {
    return listings.listMarket(this.internal, input);
  }

  async setMarketStatus(marketId: string, status: Market['status']): Promise<Market> {
    return listings.setMarketStatus(this.internal, marketId, status);
  }

  async markets(limit: number): Promise<Market[]> {
    const capped = publishedMarketsLimit(limit);
    const rows = await loadListedMarketRows(this.sql, capped, this.futuresTestSeed);
    return rows.map(toMarket);
  }

  async convertQuote(principal: Principal, input: ConvertQuoteRequest) {
    requireScope(principal, 'trade:read');
    return this.convertQuoteFor(principal.userId, input);
  }

  private async convertQuoteFor(userId: string, input: ConvertQuoteRequest) {
    return convert.convertQuoteFor(this.internal, userId, input);
  }

  private requireStandingInstructions() {
    if (!this.standingInstructionsEnabled) {
      throw new TradeError('standing-instruction convert is not enabled', 'trade.standing_instruction_disabled');
    }
  }

  async standingConvertQuote(userId: string, _instructionId: string, input: ConvertQuoteRequest) {
    this.requireStandingInstructions();
    return this.convertQuoteFor(userId, input);
  }

  async standingConvertExecute(userId: string, instructionId: string, input: ConvertExecuteRequest): Promise<ConvertTradeWire> {
    return convert.standingConvertExecute(this.internal, userId, instructionId, input);
  }

  async convertAccept(principal: Principal, input: ConvertExecuteRequest): Promise<ConvertTradeWire> {
    return this.convertExecute(principal, input);
  }

  async convertExecute(principal: Principal, input: ConvertExecuteRequest): Promise<ConvertTradeWire> {
    return convert.convertExecute(this.internal, principal, input);
  }

  private async convertExecuteFor(
    userId: string,
    input: ConvertExecuteRequest,
    admit: (businessId: string, payload: unknown) => Promise<unknown>,
  ): Promise<ConvertTradeWire> {
    return convert.convertExecuteFor(this.internal, userId, input, admit);
  }

  async convertPairs(principal: Principal): Promise<ConvertPairs> {
    requireScope(principal, 'trade:read');
    const listed = await this.markets(500);
    const resolved = resolveAdmissionLimits();
    return convertPairs(listed, this.now(), 'limits' in resolved ? resolved.limits.maxOrder : null, !this.convertEnabled);
  }

  async placeLimitConvert(principal: Principal, input: limitConvert.PlaceLimitConvertInput): Promise<limitConvert.LimitConvertWire> {
    requireScope(principal, 'trade:write');
    return limitConvert.placeLimitConvert(this.internal, principal, input);
  }

  async limitConverts(principal: Principal): Promise<limitConvert.LimitConvertWire[]> {
    requireScope(principal, 'trade:read');
    return limitConvert.listLimitConverts(this.internal, principal);
  }

  async cancelLimitConvert(principal: Principal, id: string): Promise<limitConvert.LimitConvertWire> {
    requireScope(principal, 'trade:write');
    return limitConvert.cancelLimitConvert(this.internal, principal, id);
  }

  sweepLimitConverts(opts?: { onFailed?: (id: string, err: unknown) => void }): Promise<limitConvert.LimitSweepResult> {
    return limitConvert.sweepLimitConverts(this.internal, opts);
  }

  async convertRoute(principal: Principal, input: { from: string; to: string }): Promise<ConvertRoute> {
    requireScope(principal, 'trade:read');
    return convertRoute(await this.markets(500), this.now(), input.from, input.to);
  }

  convertList(principal: Principal, input: ConvertListQuery) {
    return listConvertHistory(this.sql, principal, input, this.now());
  }

  convertStatus(principal: Principal, clientConvertId: string) {
    return readConvertStatus(this.sql, this.ledger, principal, clientConvertId, this.now());
  }

  convertExport(principal: Principal, query: { from?: string; to?: string }) {
    return exportConvertHistory(this.sql, principal, query, this.now());
  }

  algoList(principal: Principal, query: AlgoListQuery) {
    return this.algoScheduler().then((scheduler) => listAlgoParents(this.sql, principal, query, this.now(), scheduler));
  }

  algoReports(principal: Principal, query: { algoId: string; limit?: number | null; cursor?: string | null }) {
    return listAlgoReports(this.sql, principal, query);
  }

  optionsCatalogue(principal: Principal, query: OptionsCatalogueQuery) {
    return listOptionsCatalogue(
      this.sql,
      principal,
      query,
      this.optionsSettlementAssetLaw,
      this.optionsTestQuotes,
      this.optionsQuoteSource,
    );
  }

  optionsPositions(principal: Principal) {
    return optionsPositionsDoor(principal, this.optionsDoorConfig());
  }

  optionsExercises(principal: Principal, jobsEnabled: boolean) {
    return optionsExercisesDoor(principal, { ...this.optionsDoorConfig(), jobsEnabled });
  }

  async paperOptionsAccount(principal: Principal): Promise<PaperOptionsAccount> {
    requireScope(principal, 'trade:read');
    return this.paperOptions.account(principal.userId);
  }

  async paperOptionsPositions(principal: Principal): Promise<PaperOptionPosition[]> {
    requireScope(principal, 'trade:read');
    return this.paperOptions.positions(principal.userId);
  }

  settlePaperOptions(now: Date = this.now()) {
    return this.paperOptions.settleExpired(now);
  }

  optionsMarginPreview(principal: Principal) {
    return optionsMarginPreviewDoor(principal, this.optionsDoorConfig());
  }

  rfqList(principal: Principal, query: RfqListQuery) {
    return listRfqHistory(this.sql, principal, query);
  }

  rfqBoard(principal: Principal, query: RfqListQuery) {
    return listRfqBoard(this.sql, principal, query, this.now());
  }

  rfqExport(principal: Principal, query: { from?: string; to?: string }) {
    return exportRfqHistory(this.sql, principal, query);
  }

  scaleCreate(principal: Principal, input: ScaleCreateInput) {
    return createScaleGroup(this.scalePorts(), principal, input);
  }

  scaleGet(principal: Principal, groupId: string) {
    return getScaleGroup(this.scalePorts(), principal, groupId);
  }

  scaleCancel(principal: Principal, groupId: string) {
    return cancelScaleGroup(this.scalePorts(), principal, groupId);
  }

  private optionsDoorConfig() {
    return { settlementAssetLaw: this.optionsSettlementAssetLaw, settlementFixing: this.optionsSettlementFixing };
  }

  private scalePorts() {
    return convert.scalePorts(this.internal);
  }

  private async buildConvertQuote(userId: string, input: ConvertQuoteRequest) {
    return convert.buildConvertQuote(this.internal, userId, input);
  }

  async placeOrder(principal: Principal, input: PlaceOrderInput): Promise<OrderRecord> {
    return orderPlace.placeOrder(this.internal, principal, input);
  }

  async placeBuybackIocBuy(input: buyback.BuybackIocBuyInput): Promise<buyback.BuybackIocBuyResult> {
    return buyback.placeBuybackIocBuy(this.internal, input);
  }

  private async placeOrderInner(
    principal: Principal,
    input: PlaceOrderInput,
    kind: TradingOperationKind = 'order.place',
    parentBusinessId?: string,
  ): Promise<OrderRecord> {
    return orderPlace.placeOrderInner(this.internal, principal, input, kind, parentBusinessId);
  }

  private async recordedFillSequence(marketId: string): Promise<number | undefined> {
    return orderPlace.recordedFillSequence(this.internal, marketId);
  }

  private async refuseRestartedEngineSequence(market: Market): Promise<void> {
    return orderPlace.refuseRestartedEngineSequence(this.internal, market);
  }

  private async executeAdmittedOrder(evidence: Record<string, unknown>): Promise<OrderRecord> {
    return orderPlace.executeAdmittedOrder(this.internal, evidence);
  }

  private async placePaperOrderIsolated(
    principal: Principal,
    input: PlaceOrderInput,
    market: Market,
    orderType: OrderType,
    tif: TimeInForce,
    lifecycleProof: LifecycleAdmissionProof,
  ): Promise<OrderRecord> {
    return orderPlace.placePaperOrderIsolated(this.internal, principal, input, market, orderType, tif, lifecycleProof);
  }

  async cancelOrder(principal: Principal, orderId: string): Promise<OrderRecord> {
    return orderChange.cancelOrder(this.internal, principal, orderId);
  }

  async amendOrder(principal: Principal, orderId: string, input: AmendOrderInput): Promise<AmendOrderOutcome> {
    return orderChange.amendOrder(this.internal, principal, orderId, input);
  }

  private amendOutcome(
    order: OrderRecord,
    code: AmendOutcomeCode,
    reasonCode: string | null,
    reconciliationRequired: boolean,
    idempotent: boolean,
    priority: AmendPriority | null,
  ): AmendOrderOutcome {
    return orderChange.amendOutcome(this.internal, order, code, reasonCode, reconciliationRequired, idempotent, priority);
  }

  private async applyNativeAmendHold(
    order: OrderRecord,
    market: Market,
    newRemaining: Amount,
    version: number,
    sequence: number | null,
    amendContext?: orderChange.NativeAmendContext,
  ): Promise<void> {
    return orderChange.applyNativeAmendHold(this.internal, order, market, newRemaining, version, sequence, amendContext);
  }

  async replaceOrder(principal: Principal, originalOrderId: string, input: PlaceOrderInput): Promise<ReplaceOrderOutcome> {
    return orderChange.replaceOrder(this.internal, principal, originalOrderId, input);
  }

  private replaceOutcome(
    original: OrderRecord,
    replacement: OrderRecord | null,
    code: ReplaceOutcomeCode,
    reasonCode: string | null,
    reconciliationRequired = false,
    idempotent = false,
  ): ReplaceOrderOutcome {
    return orderChange.replaceOutcome(this.internal, original, replacement, code, reasonCode, reconciliationRequired, idempotent);
  }

  /**
   * Cancel every open/pending order for the principal (optional market filter).
   * Sequential on purpose: each cancel is its own hold-release money path.
   */
  async cancelAllOrders(principal: Principal, marketId?: string, kind?: MarketKind): Promise<OrderRecord[]> {
    return orderChange.cancelAllOrders(this.internal, principal, marketId, kind);
  }

  async massCancelOrders(principal: Principal, marketId: string): Promise<OrderRecord[]> {
    return orderChange.massCancelOrders(this.internal, principal, marketId);
  }

  protected async applySubmitResult(market: Market, orderId: string, result: EngineSubmitResult): Promise<void> {
    return fillFlow.applySubmitResult(this.internal, market, orderId, result);
  }

  protected async settleOutcome(market: Market, fills: readonly EngineFill[], cancellations: readonly EngineCancellation[]): Promise<void> {
    return fillFlow.settleOutcome(this.internal, market, fills, cancellations);
  }

  private async finalizeOcoWhenNoLegLive(
    marketId: string,
    legId: string,
    reason?: string | null,
    status: 'cancelled' | 'expired' = 'cancelled',
  ): Promise<boolean> {
    return fillFlow.finalizeOcoWhenNoLegLive(this.internal, marketId, legId, reason, status);
  }

  async recordOcoLegEnd(legId: string, remainingQty: string, reason?: string | null): Promise<void> {
    return fillFlow.recordOcoLegEnd(this.internal, legId, remainingQty, reason);
  }

  async ocoExecutionSettled(parentId: string, opts: { requireBothLegs?: boolean } = {}): Promise<boolean> {
    return fillFlow.ocoExecutionSettled(this.internal, parentId, opts);
  }

  private async insertFillLeg(leg: {
    id: string;
    orderId: string;
    counterOrderId: string;
    marketId: string;
    symbol: string;
    userId: string;
    side: 'buy' | 'sell';
    role: 'maker' | 'taker';
    price: bigint;
    qty: bigint;
    quoteAmount: bigint;
    feeAsset: string;
    feeAmount: bigint;
    feeBps: number;
    rebate?: { readonly bps: number; readonly amount: bigint; readonly asset: string } | null;
    sequence: number;
    attribution: AuthAttribution;
  }): Promise<void> {
    return fillFlow.insertFillLeg(this.internal, leg);
  }

  private async settleFill(market: Market, fill: EngineFill): Promise<void> {
    return fillFlow.settleFill(this.internal, market, fill);
  }

  private async notifyAffiliateAccrue(input: {
    fillId: string;
    makerUserId: string;
    takerUserId: string;
    makerFee: Amount;
    takerFee: Amount;
    makerFeeAsset: string;
    takerFeeAsset: string;
  }): Promise<void> {
    return fillFlow.notifyAffiliateAccrue(this.internal, input);
  }

  bindPlatformPauses(read: () => Promise<PauseSnapshot>): void {
    this.readPlatformPauses = read;
  }

  platformPauses(): Promise<PauseSnapshot> {
    return this.readPlatformPauses();
  }

  bindCopyMirrorFill(observe: NonNullable<TradeServiceOptions['onCopyMirrorFill']>): void {
    this.onCopyMirrorFill = observe;
  }

  private async notifyCopyMirrorFill(notice: {
    orderId: string;
    fillId: string;
    side: 'buy' | 'sell';
    price: Amount;
    qty: Amount;
  }): Promise<void> {
    return fillFlow.notifyCopyMirrorFill(this.internal, notice);
  }

  private async notifyAffiliatePayout(input: {
    fillId: string;
    makerUserId: string;
    takerUserId: string;
    makerFee: Amount;
    takerFee: Amount;
    makerFeeAsset: string;
    takerFeeAsset: string;
  }): Promise<void> {
    return fillFlow.notifyAffiliatePayout(this.internal, input);
  }

  private async assertOwnerFeeSchedulePublished(market: Pick<Market, 'kind' | 'symbol'>, at?: Date, tierId?: string): Promise<void> {
    return holds.assertOwnerFeeSchedulePublished(this.internal, market, at, tierId);
  }

  private feeScheduleAt(at: Date): Promise<OwnerFeeSchedule> {
    return feeScheduleAtStore(this.sql, this.feeSchedule, at);
  }

  async feeTierAt(userId: string, at: Date = this.now()): Promise<string> {
    return feeTierAtStore(this.sql, await this.feeScheduleAt(at), userId, at);
  }

  private async ratesForFill(
    makerDiscountBps: number,
    takerDiscountBps: number,
    kind: 'spot' | 'futures' | 'options' = 'spot',
    symbol?: string,
    placedAt: { readonly maker: Date; readonly taker: Date } = { maker: this.now(), taker: this.now() },
    tiers?: { readonly maker: string; readonly taker: string },
  ): Promise<{ makerFeeBps: number; takerFeeBps: number; makerRebateBps: number }> {
    return holds.ratesForFill(this.internal, makerDiscountBps, takerDiscountBps, kind, symbol, placedAt, tiers);
  }

  private ratesForSchedule(
    schedule: OwnerFeeSchedule,
    makerDiscountBps: number,
    takerDiscountBps: number,
    kind: 'spot' | 'futures' | 'options',
    symbol?: string,
    tierId?: string,
  ) {
    return holds.ratesForSchedule(this.internal, schedule, makerDiscountBps, takerDiscountBps, kind, symbol, tierId);
  }

  private assertFillFeesPostable(
    sequence: number,
    symbol: string,
    takerSide: 'buy' | 'sell',
    qty: Amount,
    quoteAmount: Amount,
    rates: { makerFeeBps: number; takerFeeBps: number },
  ): void {
    return holds.assertFillFeesPostable(this.internal, sequence, symbol, takerSide, qty, quoteAmount, rates);
  }

  private async fillEvidence(orderId: string): Promise<{ count: number; qty: Amount }> {
    return holds.fillEvidence(this.internal, orderId);
  }

  private async remainingHold(sql: Queryable, order: OrderRecord): Promise<Amount> {
    return holds.remainingHold(this.internal, sql, order);
  }

  protected async finalize(orderId: string, status: Extract<OrderStatus, 'filled' | 'rejected'>, reason?: string | null): Promise<void>;
  protected async finalize(
    orderId: string,
    status: Extract<OrderStatus, 'cancelled' | 'expired'>,
    reason: string | null | undefined,
    evidence: holds.CancelEvidence,
  ): Promise<void>;
  protected async finalize(
    orderId: string,
    status: Extract<OrderStatus, 'cancelled' | 'filled' | 'expired' | 'rejected'>,
    reason?: string | null,
    evidence?: holds.CancelEvidence,
  ): Promise<void> {
    if (status === 'cancelled' || status === 'expired')
      return holds.finalize(this.internal, orderId, status, reason, evidence as holds.CancelEvidence);
    return holds.finalize(this.internal, orderId, status, reason);
  }

  private async holdUnknownWaitSeconds(orderId: string, asOf?: string): Promise<number> {
    return holds.holdUnknownWaitSeconds(this.internal, orderId, asOf);
  }

  private async deleteAbsentHoldUnknownPastBound(orderId: string, readStartedAt: string): Promise<number> {
    return holds.deleteAbsentHoldUnknownPastBound(this.internal, orderId, readStartedAt);
  }

  private async cancelAbsentHoldUnknownPastBound(orderId: string, readStartedAt: string): Promise<number> {
    return holds.cancelAbsentHoldUnknownPastBound(this.internal, orderId, readStartedAt);
  }

  private orderIsTaker(order: OrderRecord): boolean {
    return order.type === 'market' || order.tif === 'IOC' || order.tif === 'FOK';
  }

  private async takerOlderThanCap(orderId: string): Promise<boolean> {
    return holds.takerOlderThanCap(this.internal, orderId);
  }

  private async holdUnknownSubmitRefusal(order: OrderRecord, market: Market): Promise<string | null> {
    return holds.holdUnknownSubmitRefusal(this.internal, order, market);
  }

  private async rejectBookedHoldUnknown(order: OrderRecord, detail: string): Promise<OrderRecord> {
    return holds.rejectBookedHoldUnknown(this.internal, order, detail);
  }

  private async submitBookedHoldUnknown(order: OrderRecord): Promise<OrderRecord> {
    return holds.submitBookedHoldUnknown(this.internal, order);
  }

  private async repostAbsentHold(order: OrderRecord): Promise<OrderRecord> {
    return holds.repostAbsentHold(this.internal, order);
  }

  private noteHoldUnknown(alert: HoldUnknownAlert): void {
    return holds.noteHoldUnknown(this.internal, alert);
  }

  private async readHoldByKey(order: { readonly id: string; readonly userId: string }): Promise<HoldRead> {
    return holds.readHoldByKey(this.internal, order);
  }

  private async openAndSubmit(market: Market, orderId: string, request: EngineSubmitRequest): Promise<OrderRecord> {
    return holds.openAndSubmit(this.internal, market, orderId, request);
  }

  private async resumeHoldUnknown(order: OrderRecord, source: 'retry' | 'sweep'): Promise<OrderRecord> {
    return holds.resumeHoldUnknown(this.internal, order, source);
  }

  async sweepHoldUnknown(limit = 50): Promise<HoldUnknownSweepResult> {
    return holds.sweepHoldUnknown(this.internal, limit);
  }

  async sweepUnbookedFills(opts: { minAgeSeconds?: number; limit?: number } = {}): Promise<fillBooking.UnbookedFillSweepResult> {
    return fillBooking.sweepUnbookedFills(this.internal, opts);
  }

  async checkClosedOrderHolds(opts: { minAgeSeconds?: number; limit?: number } = {}): Promise<fillBooking.ClosedOrderHoldCheckResult> {
    return fillBooking.checkClosedOrderHolds(this.internal, opts);
  }

  private async markRecoveryRequired(orderId: string, reason: RecoveryReason): Promise<void> {
    return holds.markRecoveryRequired(this.internal, orderId, reason);
  }

  private async finalizeIfComplete(orderId: string): Promise<void> {
    return holds.finalizeIfComplete(this.internal, orderId);
  }

  private async publishXp(order: OrderRecord, status: OrderStatus): Promise<void> {
    return events.publishXp(this.internal, order, status);
  }

  private async publishOrderUpdated(order: OrderRecord): Promise<void> {
    return events.publishOrderUpdated(this.internal, order);
  }

  async settleFillEvent(input: {
    marketId: string;
    makerOrderId: string;
    takerOrderId: string;
    price: string;
    qty: string;
    sequence: number;
    makerAccountId?: string;
    takerAccountId?: string;
  }): Promise<void> {
    return events.settleFillEvent(this.internal, input);
  }

  async releaseOnCancelEvent(orderId: string, remainingQty: string, reason?: string): Promise<void> {
    return events.releaseOnCancelEvent(this.internal, orderId, remainingQty, reason);
  }

  async getOrder(principal: Principal, orderId: string): Promise<OrderRecord> {
    return reads.getOrder(this.internal, principal, orderId);
  }

  async orderAmendments(principal: Principal, orderId: string): Promise<OrderAmendment[]> {
    return reads.orderAmendments(this.internal, principal, orderId);
  }

  async findClientOrder(
    principal: Principal,
    input: { symbol?: string; marketId?: string; clientOrderId?: string },
  ): Promise<OrderRecord | null> {
    return reads.findClientOrder(this.internal, principal, input);
  }

  async openOrders(principal: Principal, marketId: string | undefined, limit: number): Promise<OrderRecord[]> {
    return reads.openOrders(this.internal, principal, marketId, limit);
  }

  async adminOpenOrders(principal: Principal, limit: number): Promise<OrderRecord[]> {
    return reads.adminOpenOrders(this.internal, principal, limit);
  }

  async orderHistory(
    principal: Principal,
    input: {
      marketId?: string;
      limit: number;
      sinceMs?: number;
      untilMs?: number;
      side?: 'buy' | 'sell';
      status?: 'filled' | 'cancelled' | 'rejected' | 'expired';
      type?: 'market' | 'limit' | 'stop_limit' | 'stop';
      before?: string;
    },
  ): Promise<OrderRecord[]> {
    return reads.orderHistory(this.internal, principal, input);
  }

  async myFills(principal: Principal, limit: number, marketId?: string, sinceMs?: number): Promise<FillRecord[]> {
    return reads.myFills(this.internal, principal, limit, marketId, sinceMs);
  }

  async fillsForOrder(principal: Principal, orderId: string, limit: number): Promise<FillRecord[]> {
    return reads.fillsForOrder(this.internal, principal, orderId, limit);
  }

  async everyFillOfOrder(principal: Principal, orderId: string): Promise<FillRecord[]> {
    return reads.everyFillOfOrder(this.internal, principal, orderId);
  }

  async everyFillOfOrders(principal: Principal, orderIds: readonly string[]): Promise<Map<string, FillRecord[]>> {
    return reads.everyFillOfOrders(this.internal, principal, orderIds);
  }

  async findOrder(orderId: string): Promise<OrderRecord | null> {
    const rows = await this.sql<OrderRow[]>`SELECT * FROM trade.orders WHERE id = ${orderId}`;
    const row = rows[0];
    return row ? toOrder(row) : null;
  }

  async engineLiveOrderIds(marketId: string): Promise<ReadonlySet<string>> {
    const listed = await this.matching.listOrders(marketId);
    if (listed.orders.length >= MATCHING_RESTING_ORDERS_PAGE) {
      throw new MatchingUnavailableError(
        `svc-matching listed ${listed.orders.length} resting orders on ${marketId}, a full page; absence cannot be proven`,
      );
    }
    return new Set(listed.orders.map((o) => settlementOrderId(o.orderId)));
  }

  async reconcileOrder(orderId: string, opts: reconcile.ReconcileOptions = {}): Promise<ReconcileResult> {
    return reconcile.reconcileOrder(this.internal, orderId, opts);
  }

  async marketById(marketId: string): Promise<Market | null> {
    return reads.marketById(this.internal, marketId);
  }

  async marketBySymbol(symbol: string): Promise<Market | null> {
    const row = await loadMarketBySymbol(this.sql, symbol, this.futuresTestSeed);
    return row ? toMarket(row) : null;
  }

  /**
   * Public trade tape for a market (CCXT `fetchTrades`).
   *
   * One print per match — the taker leg only — so the tape is not doubled.
   * User ids and order ids are intentionally omitted; this is the public print,
   * not `myFills`. Empty market → empty array (honest 200, not an error).
   * Optional `sinceMs` filters `fills.ts >= since` in SQL (timestamptz via Date).
   *
   * Limit is required — same inner door as HTTP trades. Missing / non-integer /
   * out of 1..500 refuses (never invent 100). Owner/HTTP may pass 100 explicitly.
   */
  async publicTape(marketId: string, limit: number, sinceMs?: number): Promise<PublicTapePrint[]> {
    return reads.publicTape(this.internal, marketId, limit, sinceMs);
  }

  async tradedThrough(marketId: string, side: OrderSide, price: Amount, sinceMs: number): Promise<Amount> {
    return reads.tradedThrough(this.internal, marketId, side, price, sinceMs);
  }

  async candles(marketId: string, timeframe: Timeframe, limit: number, sinceMs?: number) {
    return reads.candles(this.internal, marketId, timeframe, limit, sinceMs);
  }

  async createTwap(
    principal: Principal,
    input: {
      symbol?: string;
      marketId?: string;
      side: OrderSide;
      totalQty: Amount;
      durationMs: number;
      sliceIntervalMs: number;
      limitPrice?: Amount | null;
      subAccountId?: string;
      clientAlgoId?: string;
      kind?: string;
      participationBps?: number;
      povBasis?: PovBasis;
      randomSeed?: number;
      triggerPrice?: Amount;
      chaseDistanceBps?: number;
    },
  ): Promise<TwapParent> {
    return twap.createTwap(this.internal, principal, input);
  }

  async getAlgo(principal: Principal, parentId: string): Promise<TwapParent> {
    requireScope(principal, 'trade:read');
    return hydrateAlgoIfMissing(this.algo, this.algoStore, principal.userId, parentId);
  }

  async algoPlan(principal: Principal, parentId: string): Promise<readonly Amount[]> {
    await this.getAlgo(principal, parentId);
    return this.algo.planOf(parentId) ?? [];
  }

  async previewTwapSizes(
    principal: Principal,
    input: { symbol: string; totalQty: Amount; durationMs: number; sliceIntervalMs: number; randomSeed?: number },
  ): Promise<readonly Amount[]> {
    requireScope(principal, 'trade:read');
    const market = await this.requireMarket({ symbol: input.symbol });
    assertSpotSurface(market, 'TWAP');
    assertTradable(market);
    assertQty(market, input.totalQty);
    const slices = this.algo.previewTwapPlan(input, market.lotSize);
    if (input.randomSeed != null) assertSmallestSliceTradable(market, slices);
    return slices;
  }

  async recoverAdmittedAlgo(userId: string, parentId: string): Promise<TwapParent | null> {
    return twap.recoverAdmittedAlgo(this.internal, userId, parentId);
  }

  async algoProgress(principal: Principal, parentId: string): Promise<AlgoProgressView> {
    return twap.algoProgress(this.internal, principal, parentId);
  }

  async algoResult(principal: Principal, parentId: string): Promise<AlgoResult> {
    return twap.algoResult(this.internal, principal, parentId);
  }

  algoPolicy(): AlgoPolicySummary {
    return describeAlgoPolicy({ createEnabled: this.algoEnabled, jobsEnabled: this.algoJobsEnabled });
  }

  async algoScheduler(): Promise<AlgoSchedulerView> {
    return twap.algoScheduler(this.internal);
  }

  async pauseAlgo(principal: Principal, parentId: string): Promise<TwapParent> {
    requireScope(principal, 'trade:write');
    await hydrateAlgoIfMissing(this.algo, this.algoStore, principal.userId, parentId);
    return persistAlgoMutation(this.algo, this.algoStore, this.algo.pause(principal.userId, parentId));
  }

  async resumeAlgo(principal: Principal, parentId: string): Promise<TwapParent> {
    return twap.resumeAlgo(this.internal, principal, parentId);
  }

  async amendAlgo(principal: Principal, parentId: string, change: { totalQty?: Amount; triggerPrice?: Amount }): Promise<TwapParent> {
    return twap.amendAlgo(this.internal, principal, { parentId, change });
  }

  async cancelAlgo(principal: Principal, parentId: string): Promise<TwapParent> {
    return twap.cancelAlgo(this.internal, principal, parentId);
  }

  async tickAlgo(parentId: string) {
    return twap.tickAlgo(this.internal, parentId);
  }

  async tickAllAlgos() {
    return twap.tickAllAlgos(this.internal);
  }

  private async replayStoredAlgo(userId: string, clientAlgoId: string | undefined): Promise<TwapParent | null> {
    return twap.replayStoredAlgo(this.internal, userId, clientAlgoId);
  }

  private installAlgoPlaceGrant(record: TwapParentRecord): void {
    return twap.installAlgoPlaceGrant(this.internal, record);
  }

  private async requireMarket(input: { symbol?: string; marketId?: string }): Promise<Market> {
    const market = input.marketId ? await this.marketById(input.marketId) : input.symbol ? await this.marketBySymbol(input.symbol) : null;
    if (!market) throw new TradeError(`market ${input.symbol ?? input.marketId ?? '(unspecified)'} not found`, 'trade.market_not_found');
    return market;
  }

  private async assertOwnerOrderLimit(market: Market, qty: Amount, price: Amount | null): Promise<void> {
    const resolved = resolveAdmissionLimits();
    if ('refusal' in resolved) throw new TradeError(resolved.refusal.message, resolved.refusal.code as TradeErrorCode);
    const { limits } = resolved;
    if (limits.maxOrder == null) return;
    let reference = price;
    if (reference == null) {
      const depth = await this.matching.depth(market.id, 1);
      const bid = depth.bids[0];
      reference = bid ? parseAmount(bid[0]) : null;
    }
    if (reference == null || reference <= 0n) {
      throw new TradeError(
        `order notional cannot be valued (no reference price) so it cannot be checked against the max-order limit of ${limits.maxOrder} ${market.quoteAsset}`,
        'trade.limit_max_order',
      );
    }
    const refusal = checkMaxOrder({ limits, quoteAsset: market.quoteAsset, price: reference, qty });
    if (refusal) throw new TradeError(refusal.message, refusal.code as TradeErrorCode);
  }

  private async assertOpenOrdersCap(userId: string, clientOrderId: string): Promise<void> {
    const resolved = resolveOpenOrdersCap();
    if ('refusal' in resolved) throw new TradeError(resolved.refusal.message, resolved.refusal.code);
    if (resolved.cap == null) return;
    if (await this.isPendingBracketExit(userId, clientOrderId)) return;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM trade.orders o
        JOIN trade.markets m ON m.id = o.market_id
       WHERE o.user_id = ${userId} AND NOT m.paper AND o.status IN ('pending', 'open', 'recovery_required', 'hold_unknown')
    `;
    const refusal = checkMaxOpenOrders({ cap: resolved.cap, openCount: row?.n ?? 0 });
    if (refusal) throw new TradeError(refusal.message, refusal.code as TradeErrorCode);
  }

  private async isPendingBracketExit(
    userId: string,
    clientOrderId: string,
    opts: { entryDone?: boolean; marketId?: string } = {},
  ): Promise<boolean> {
    const named = /^(bracket|oto):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):(exit|close)$/.exec(clientOrderId);
    if (!named || (named[1] === 'bracket') !== (named[3] === 'exit')) return false;
    const kind = named[1]!;
    const exitOf = named[2]!;
    const pending = opts.entryDone
      ? await this.sql`
          SELECT 1 FROM trade.order_bracket_intent i JOIN trade.orders o ON o.id = i.order_id
           WHERE i.order_id = ${exitOf} AND i.user_id = ${userId} AND i.kind = ${kind} AND i.exit_order_id IS NULL
             AND o.status NOT IN ('open', 'pending', 'recovery_required', 'hold_unknown')
             AND o.market_id = ${opts.marketId ?? null}
        `
      : await this.sql`
          SELECT 1 FROM trade.order_bracket_intent
           WHERE order_id = ${exitOf} AND user_id = ${userId} AND kind = ${kind} AND exit_order_id IS NULL
        `;
    return pending.length > 0;
  }

  private async slippageCap(marketId: string): Promise<number | null> {
    return (await operatorSlippageCapBps(this.sql, marketId)) ?? this.slippageCapBps;
  }

  private async bestAsk(marketId: string): Promise<Amount | null> {
    const depth = await this.matching.depth(marketId, 1);
    const best = depth.asks[0];
    return best ? parseAmount(best[0]) : null;
  }

  private async touch(marketId: string): Promise<Touch> {
    const depth = await this.matching.depth(marketId, 1);
    const bid = depth.bids[0];
    const ask = depth.asks[0];
    return { bid: bid ? parseAmount(bid[0]) : null, ask: ask ? parseAmount(ask[0]) : null };
  }

  private async bestBid(marketId: string): Promise<Amount | null> {
    const depth = await this.matching.depth(marketId, 1);
    const best = depth.bids[0];
    return best ? parseAmount(best[0]) : null;
  }

  protected toEngineRequest(
    orderId: string,
    userId: string,
    input: PlaceOrderInput,
    orderType: OrderType,
    tif: TimeInForce,
    protectionPrice: Amount | null,
    lifecycleProof: LifecycleAdmissionProof,
  ): EngineSubmitRequest {
    // A market BUY goes to the engine as a marketable IOC LIMIT at its
    // protection price. That is not a workaround — it is what makes "the engine
    // only ever matches funded orders" true for an order type that has no price
    // of its own. FOK is preserved because it is a different promise to the
    // caller, and the engine keeps it either way.
    //
    // A market SELL with `minProtectionPrice` is the convert M-03 sell half:
    // same shape (marketable IOC limit), floor rather than ceiling, so the
    // engine cannot print below the avg the user already accepted.
    if (orderType === 'market' && protectionPrice != null) {
      return {
        orderId,
        accountId: userId,
        type: 'limit',
        side: input.side,
        qty: formatAmount(input.qty),
        price: formatAmount(protectionPrice),
        stopPrice: null,
        tif: tif === 'FOK' ? 'FOK' : 'IOC',
        lifecycleProof,
      };
    }

    if (orderType === 'market') {
      return {
        orderId,
        accountId: userId,
        type: 'market',
        side: input.side,
        qty: formatAmount(input.qty),
        price: null,
        stopPrice: null,
        tif: tif === 'FOK' ? 'FOK' : 'IOC',
        lifecycleProof,
      };
    }

    return {
      orderId,
      accountId: userId,
      type: 'limit',
      side: input.side,
      qty: formatAmount(input.qty),
      price: formatAmount(input.price as Amount),
      stopPrice: null,
      tif,
      lifecycleProof,
    };
  }

  private async noteOrderEvent(order: OrderRecord, kind: OrderEventKind, code: string): Promise<void> {
    await appendOrderEvent(this.sql, {
      orderId: order.id,
      parentId: parentIdFromClientOrder(order.clientOrderId),
      kind,
      quantity: formatAmount(order.qty),
      price: order.price === null ? null : formatAmount(order.price),
      code,
    });
  }

  private async notePartialIfOpen(orderId: string, quantity: string, price: string, code: string): Promise<void> {
    const order = await this.findOrder(orderId);
    if (!order || order.filledQty <= 0n || order.filledQty >= order.qty) return;
    await appendOrderEvent(this.sql, {
      orderId: order.id,
      parentId: parentIdFromClientOrder(order.clientOrderId),
      kind: 'partial',
      quantity,
      price,
      code,
    });
  }

  private async refreshFilledQty(orderId: string): Promise<void> {
    await this.sql`
      UPDATE trade.orders o
         SET filled_qty = COALESCE((SELECT SUM(f.qty) FROM trade.fills f WHERE f.order_id = o.id), 0),
             updated_at = now()
       WHERE o.id = ${orderId}
    `;
  }
}
