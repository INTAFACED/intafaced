/**
 * Futures position open/close + positionUpdated fan-out (trade.futures F3–F4).
 *
 * STATE in trade.positions; MARGIN only via ledger recipes (Doctrine §0.6).
 * Publishes `positionUpdated` so svc-ws private positions channel is not silent
 * after real opens.
 *
 * NO PRICE IN THIS FILE COMES FROM THE CALLER
 *
 * `docs/adr/2026-08-05-futures-risk-and-mark-law.md`: **a price that moves money
 * is never supplied by the party it pays.**
 *
 * `open()` used to take `entryPrice` and `close()` used to take `exitPrice`,
 * both straight off the request. Entry price sizes the margin lock; exit price
 * is the entire realised PnL. A caller who named their own exit price named
 * their own profit, and `futuresRealizeProfit` paid it out of a house pot. The
 * service was careful everywhere else — `funding-tick.ts` tells its own oracle
 * "implementations MUST NOT invent a placeholder rate" — but the guard was on
 * the source and not on the caller, and a rule that stops the engine inventing a
 * price while the API accepts one from whoever is being paid protects nothing.
 *
 * Both prices now come from the injected `MarkSource`, which reads the venue
 * fabric or the matching book. Neither is anything a request body can set, and
 * both arrive labelled so `mark-policy.ts` can refuse them.
 *
 * The refusal shape matters as much as the source: a request that carries a
 * price is REFUSED at the REST edge rather than silently re-priced, so a caller
 * learns instead of getting different behaviour than they asked for.
 */
import type { Sql, TransactionSql } from 'postgres';
import { claimRow } from '@intafaced/db';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { TradingControlError, canonicalPayload, type TradingAdmissionPort } from '../controls/trading-controls.js';
import { businessPayload } from '../controls/business-payload.js';
import { positionIdFor } from './ids.js';
import {
  POST_IN_FLIGHT_BOUND_SECONDS,
  div,
  formatAmount,
  futuresOrderMarginAccount,
  parseAmount,
  positionCollateralAccount,
  provesPostNotCommitted,
  SCALE as LEDGER_SCALE,
  userAvailable,
  type Amount,
  type LedgerTx,
  add as addAmount,
} from '@intafaced/ledger-client';
import type { TradeLedger } from '../trade-ledger.js';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { Position } from '@intafaced/exchange-contract';
import type { EventBus } from '@intafaced/events';
import { checkLeverage, initialMargin, LEVERAGE_CAP_UNSET } from './initial-margin.js';
import { checkCollateralClassForMargin, checkMarginModeForFuturesOpen } from './margin-mode.js';
import { planClose } from './close-planner.js';
import type { DerivativesAccessGate } from './derivatives-access.js';
import { planLiquidation, unrealizedPnl } from './liquidation-planner.js';
import { defaultLiquidationId, type DepthNotionalSource, type MarkRequest, type MarkSource } from './liquidation-tick.js';
import { DEPTH_UNKNOWN, FuturesLadderError, planLadderRung, type FuturesLadderPolicy } from './maintenance-ladder.js';
import { tierCrossing, type RiskTierCrossing } from './risk-tier-confirm.js';
import {
  openInterestRefusal,
  openInterestRoom,
  openInterestUnsetRefusal,
  type OpenInterestLimits,
  type OpenInterestRoom,
} from './open-interest-limits.js';
import { liquidationPriceFor } from './liquidation-price.js';
import {
  DEFAULT_FUTURES_MARK_POLICY,
  acceptableForEntry,
  acceptableForLiquidation,
  acceptableForMarking,
  markMissing,
  type FuturesQuotedMark,
  type MarkPolicy,
} from './mark-policy.js';
import { PROFIT_SOURCE_UNCONFIGURED, type ProfitSource } from './profit-source.js';
import { callKey, futuresReleaseCall } from './close-calls.js';
import { futuresAddCall, futuresLockCall } from './margin-recipe-calls.js';
import { payOrOweProfit } from './futures-payouts.js';
import { INSURANCE_UNDERFUNDED, checkInsuranceBound } from './insurance-bound.js';
import { breakerBasis, readAcceptedMark, type PreviousMark } from './accepted-mark.js';
import { TradeError } from '../spot/types.js';
import { PRETRADE_LIMIT_HTTP_STATUS, checkOpenAdmission } from './pretrade-limits.js';
import { assertDatedFuturesTradable } from './dated-futures.js';
import {
  COLLATERAL_UNREADABLE,
  HAIRCUT_CREDIT_SHORT,
  HAIRCUT_UNSET,
  collateralCredit,
  decideOpenCredit,
  readOwnerHaircutBps,
  requireOwnerHaircutBps,
} from './haircut-credit.js';
import { checkCloseQuantity, planProportionalClose } from './desk-quantity.js';
import { mixedAssetSummary, summarizeMargin, type MarginSummary } from './margin-summary.js';
import { readTradePlanes } from './plane-capabilities.js';
import { assertEmailProved, type EmailProofSource } from '../spot/email-proof.js';
import { decideModeWrite, presentAccountMode, type AccountModeRead, type StoredAccountMode } from './account-mode.js';
import {
  holdOf,
  MatchedFuturesOrders,
  type FuturesOrderQuery,
  type MatchedFillEvent,
  OrderRow,
  type PlaceMatchedOrderInput,
} from './matched-orders.js';
import type { FeeRates } from './matched-order-plan.js';
import type { MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';

const CLOSE_LOCK_TIMEOUT_MS = 3_000;

const PG_LOCK_NOT_AVAILABLE = '55P03';

function isLockTimeout(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === PG_LOCK_NOT_AVAILABLE;
}

function publishedFlagOn(raw: string | undefined): boolean {
  if (raw == null) return false;
  return ['1', 'true', 'on', 'yes'].includes(raw.trim().toLowerCase());
}

function closeIdFor(positionId: string): string {
  return `close:${positionId}`;
}

export class FuturesError extends Error {
  readonly rung?: 'closing' | 'partial';
  readonly addMarginAllowed?: boolean;

  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
    extra?: { readonly rung?: 'closing' | 'partial'; readonly addMarginAllowed?: boolean },
  ) {
    super(message);
    this.name = 'FuturesError';
    this.rung = extra?.rung;
    this.addMarginAllowed = extra?.addMarginAllowed;
  }
}

export interface OpenPositionInput {
  userId: string;
  symbol: string;
  side: 'long' | 'short';
  size: Amount;
  leverage: Amount;
  marginMode?: 'isolated';
  collateralClass?: string;
  clientOpenId: string;
  reduceOnly?: boolean;
  positionMode?: 'one_way' | 'hedge';
}

export interface SetLeverageInput {
  userId: string;
  symbol: string;
  leverage: Amount;
  positionId?: string;
  clientAdjustmentId?: string;
}

export interface AddIsolatedMarginInput {
  userId: string;
  symbol: string;
  amount: Amount;
  positionId?: string;
  clientAdjustmentId?: string;
  collateralClass?: string;
}

export type ReduceIsolatedMarginInput = AddIsolatedMarginInput;

const LEVERAGE_WOULD_LIQUIDATE = 'trade.leverage_would_liquidate';
const LEVERAGE_INSUFFICIENT_MARGIN = 'trade.insufficient_margin';
const MARGIN_BELOW_INITIAL = 'trade.margin_below_initial';
const MARGIN_WOULD_LIQUIDATE = 'trade.margin_would_liquidate';
const OPEN_ROLLED_BACK = 'trade.open_rolled_back';
const MARGIN_ADJUSTMENT_IN_PROGRESS = 'trade.margin_adjustment_in_progress';
const FUTURES_REDUCE_ORDERS_RESTING = 'trade.futures_reduce_orders_resting';
export const LIQUIDATION_IN_PROGRESS = 'trade.liquidation_in_progress';
export const POSITION_UNDER_REVIEW = 'trade.position_under_review';

const TRADE_LIST_CLOSED_LIMIT_UNSET = 'trade.list_closed_limit_unset' as const;
const LIST_CLOSED_LIMIT_MAX = 500;

class ListClosedLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_LIST_CLOSED_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'ListClosedLimitUnsetError';
  }
}

function publishedListClosedLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > LIST_CLOSED_LIMIT_MAX) {
    throw new ListClosedLimitUnsetError('listClosed limit is unset — refuse to invent 100', TRADE_LIST_CLOSED_LIMIT_UNSET);
  }
  return value;
}

export interface PositionServiceDeps {
  accountAdmission?: TradingAdmissionPort;
  emailProof?: EmailProofSource;
  marks: MarkSource;
  profitSource: ProfitSource | null;
  bus?: EventBus | null;
  markPolicy?: MarkPolicy;
  maxLeverage?: Amount | null;
  now?: () => Date;
  assertDerivativesAccess?: DerivativesAccessGate;
  afterMarginLedgerPost?: (request: string) => Promise<void>;
  beforeMarginPostTx?: (request: string) => Promise<void>;
  ladder?: { depth: DepthNotionalSource; policy?: FuturesLadderPolicy };
  matchedOrders?: {
    matching: MatchingClient | null;
    enabled: boolean;
    priceBand: Amount | null;
    priceBandFor?: (marketId: string) => Promise<Amount>;
    lifecycleProof: ((marketId: string) => Promise<LifecycleAdmissionProof>) | null;
    feeRates?: ((userId: string) => Promise<FeeRates>) | null;
    slippageCapBps?: (marketId: string) => Promise<number | null>;
    openInterestLimits?: (marketId: string) => Promise<OpenInterestLimits | null>;
  };
}

export type ClosingReason = 'trade.mark_missing' | 'trade.mark_unusable';

export interface RiskStopFigures {
  readonly positionId: string;
  readonly userId: string;
  readonly marketId: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly status: PositionRow['status'];
  readonly marginMode: PositionRow['margin_mode'];
  readonly size: Amount;
  readonly markPrice: string | null;
  readonly liquidationPrice: string | null;
  readonly marginRatio: Amount | null;
  readonly ratioReason: string | null;
  readonly stopPrice: Amount | null;
  readonly stopPriceReason: string | null;
}

export const PositionRow = z.object({
  id: z.string(),
  user_id: z.string(),
  market_id: z.string(),
  side: z.enum(['long', 'short']),
  status: z.enum(['open', 'closing', 'closed', 'liquidated']),
  margin_mode: z.enum(['cross', 'isolated']),
  size: z.string(),
  entry_price: z.string(),
  leverage: z.string().nullable(),
  client_open_id: z.string().nullish(),
  margin_initial: z.string(),
  margin_current: z.string(),
  margin_asset: z.string(),
  funding_paid: z.string(),
  liq_price: z.string().nullable(),
  opened_at: z.date(),
  closed_at: z.date().nullable(),
  symbol: z.string(),
  accepted_mark: z.string().nullable(),
  accepted_mark_at: z.date().nullable(),
  closing_reason: z.string().nullable(),
  updated_at: z.date().nullish(),
  contract_size: z.string().nullish(),
  margin_adjust_seq: z.number(),
  margin_adjust_request: z.string().nullable(),
});
export type PositionRow = z.infer<typeof PositionRow>;

const PositionLotRow = PositionRow.extend({ lot_size: z.string() });
const PositionMaybeLotRow = PositionRow.extend({ lot_size: z.string().nullable() });

const storedJson = <T>() => z.custom<T>();

const OneRow = z.object({ n: z.number() });
const CountTextRow = z.object({ n: z.string() });
const OneFlagRow = z.object({ one: z.number() });
const OpenInterestSumsRow = z.object({
  market_positions: z.string().nullable(),
  market_orders: z.string().nullable(),
  account_positions: z.string().nullable(),
  account_orders: z.string().nullable(),
});
const TierExposureRow = z.object({ position: z.string().nullable(), orders: z.string().nullable() });
const PositionMarginInitialRow = z.object({ id: z.string(), margin_initial: z.string() });
export interface MarginAdjustmentReconcileResult {
  readonly examined: number;
  readonly completed: readonly { readonly positionId: string; readonly adjustmentId: string }[];
  readonly released: readonly { readonly positionId: string; readonly adjustmentId: string }[];
  readonly stillPending: readonly { readonly positionId: string; readonly adjustmentId: string }[];
  readonly errored: readonly { readonly positionId: string; readonly adjustmentId: string; readonly message: string }[];
}

const MarginAdjustmentRow = z.object({
  request_fingerprint: z.string(),
  sequence: z.number().optional(),
  status: z.enum(['pending', 'completed']),
  result: storedJson<Position>().nullable(),
  created_at: z.date().optional(),
  post_attempted_at: z.date().nullable().optional(),
  planned_delta: z.string().nullable().optional(),
});
type MarginAdjustmentRow = z.infer<typeof MarginAdjustmentRow>;

const PendingMarginAdjustmentKeyRow = z.object({
  position_id: z.string(),
  client_adjustment_id: z.string(),
  attempt_at: z.date(),
});

type ParsedMarginAdjustment =
  | { readonly kind: 'leverage'; readonly leverage: Amount }
  | { readonly kind: 'add'; readonly amount: Amount }
  | { readonly kind: 'release'; readonly amount: Amount };

type BookedMarginMovement =
  { readonly direction: 'add'; readonly amount: Amount } | { readonly direction: 'release'; readonly amount: Amount };

type ClaimedMarginAdjustment =
  | { readonly kind: 'completed'; readonly result: Position }
  | {
      readonly kind: 'pending';
      readonly positionId: string;
      readonly sequence: number;
      readonly isRetry: boolean;
      readonly postAttemptedAt: Date | null;
      readonly plannedDelta: Amount | null;
      readonly createdAt: Date;
    };

function parseMarginAdjustmentFingerprint(fingerprint: string): ParsedMarginAdjustment | null {
  if (fingerprint.startsWith('leverage:')) {
    return { kind: 'leverage', leverage: parseAmount(fingerprint.slice('leverage:'.length)) };
  }
  if (fingerprint.startsWith('add:')) {
    return { kind: 'add', amount: parseAmount(fingerprint.slice('add:'.length)) };
  }
  if (fingerprint.startsWith('release:')) {
    return { kind: 'release', amount: parseAmount(fingerprint.slice('release:'.length)) };
  }
  return null;
}

function marginAddKey(row: Pick<PositionRow, 'id' | 'user_id' | 'margin_asset'>, sequence: number): string {
  return callKey(
    futuresAddCall({
      positionId: row.id,
      userId: row.user_id,
      assetId: row.margin_asset,
      amount: 1n,
      sequence,
    }),
  );
}

function marginReleaseKey(row: Pick<PositionRow, 'id' | 'user_id' | 'margin_asset'>, sequence: number): string {
  return callKey(
    futuresReleaseCall({
      releaseId: sequence,
      positionId: row.id,
      userId: row.user_id,
      assetId: row.margin_asset,
      amount: 1n,
    }),
  );
}

function bookedMarginAmount(tx: LedgerTx, assetId: string): Amount {
  let total: Amount = 0n;
  for (const entry of tx.entries) {
    if (entry.direction === 'debit' && entry.assetId === assetId) total += entry.amount;
  }
  if (total <= 0n) {
    throw new Error(`booked margin transaction ${tx.idempotencyKey} has no positive ${assetId} debit`);
  }
  return total;
}
const LiquidationHoldRow = z.object({
  live_kind: z.custom<'partial' | 'closing'>((v) => v === 'partial' || v === 'closing' || v === 'matched').nullable(),
  latest_state: z.string().nullable(),
  claimed: z.boolean(),
  adl_planned: z.boolean(),
  funding_in_progress: z.boolean(),
});
const FillSumsRow = z.object({
  position_id: z.string(),
  realized: z.string().nullable(),
  closed: z.string().nullable(),
  opened: z.string().nullable(),
  fees: z.string(),
});
const MarketRow = z.object({
  id: z.string(),
  symbol: z.string(),
  kind: z.string(),
  status: z.string(),
  base_asset: z.string().optional(),
  quote_asset: z.string(),
  lot_size: z.string().nullish(),
  futures_contract_style: z.enum(['perpetual', 'dated']).nullable(),
  futures_expiry_at: z.date().nullable(),
  futures_settlement_fixing: z.string().nullable(),
});
const MarketLotRow = z.object({ id: z.string(), symbol: z.string(), kind: z.string(), lot_size: z.string() });
const OpenOutcomeRow = z.object({ outcome: storedJson<{ code?: string }>().nullable() });
const ReduceOnlyRequestRow = z.object({ reduce_only: z.boolean(), outcome: storedJson<ReduceOnlyOutcome>().nullable() });
const ReduceOnlyOutcomeRow = z.object({ outcome: storedJson<ReduceOnlyOutcome>().nullable() });
const CloseIntentRow = z.object({ result: storedJson<Position>() });
const PartialCloseRow = z.object({ position_id: z.string(), quantity: z.string(), realized: z.string().nullable() });
interface PartialCloseAtMark {
  readonly quantity: string;
  readonly realized: string | null;
}

function closedAtMarkFigures(
  row: PositionRow,
  partials: readonly PartialCloseAtMark[],
): { realizedPnl: string | null; closedSize: string } {
  let size = parseAmount(row.size);
  let realized: Amount | null =
    row.accepted_mark == null || row.accepted_mark.trim() === ''
      ? null
      : unrealizedPnl(row.side, size, parseAmount(row.entry_price), parseAmount(row.accepted_mark));
  for (const p of partials) {
    size = addAmount(size, parseAmount(p.quantity));
    realized = realized === null || p.realized === null ? null : addAmount(realized, parseAmount(p.realized));
  }
  return { realizedPnl: realized === null ? null : formatAmount(realized), closedSize: formatAmount(size) };
}
const CloseBatchRow = z.object({ result: storedJson<CloseAllResult>() });
const AccountModeRow = z.object({ mode: z.enum(['one_way', 'hedge']), client_mode_id: z.string() });

interface PresentExtras {
  markPrice?: string | null;
  markReason?: 'mark_missing' | 'mark_unusable' | 'mark_not_read' | null;
  realizedPnl?: string | null;
  closedSize?: string | null;
  fees?: string | null;
  maintenanceMargin?: string | null;
  maintenanceReason?: string | null;
  liquidationPrice?: string | null;
  liquidationReason?: string | null;
  replayed?: boolean;
}

const POSITION_PERCENTAGE_ROUNDING = 'half-up' as const;

export function positionPercentage(unrealized: Amount, initialMarginAmount: Amount): Amount {
  return div(unrealized * 100n, initialMarginAmount, POSITION_PERCENTAGE_ROUNDING);
}

export class PositionService {
  private readonly bus: EventBus | null;
  private readonly markPolicy: MarkPolicy;
  private readonly maxLeverage: Amount | null;
  private readonly afterMarginLedgerPost: ((request: string) => Promise<void>) | null;
  private readonly beforeMarginPostTx: ((request: string) => Promise<void>) | null;
  private readonly now: () => Date;
  private readonly matched: MatchedFuturesOrders;
  private readonly openInterestLimits: ((marketId: string) => Promise<OpenInterestLimits | null>) | null;

  constructor(
    private readonly sql: Sql,
    private readonly ledger: TradeLedger,
    private readonly deps: PositionServiceDeps,
  ) {
    this.bus = deps.bus ?? null;
    this.markPolicy = deps.markPolicy ?? DEFAULT_FUTURES_MARK_POLICY;
    this.maxLeverage = deps.maxLeverage ?? null;
    this.afterMarginLedgerPost = deps.afterMarginLedgerPost ?? null;
    this.beforeMarginPostTx = deps.beforeMarginPostTx ?? null;
    this.now = deps.now ?? (() => new Date());
    const matchedOrders = deps.matchedOrders;
    this.openInterestLimits = matchedOrders?.openInterestLimits ?? null;
    this.matched = new MatchedFuturesOrders({
      sql,
      ledger,
      matching: matchedOrders?.matching ?? null,
      enabled: matchedOrders?.enabled ?? false,
      priceBand: matchedOrders?.priceBand ?? null,
      ...(matchedOrders?.priceBandFor ? { priceBandFor: matchedOrders.priceBandFor } : {}),
      maxLeverage: this.maxLeverage,
      now: this.now,
      markFor: async (marketId, symbol, at, size) => (await this.markFor(marketId, symbol, at, size)).price,
      assertPositionIdle: (positionId) => this.sql.begin((tx) => this.assertLiquidationHold(tx, positionId, 'close')),
      lifecycleProof: matchedOrders?.lifecycleProof ?? null,
      assertDerivativesAccess: deps.assertDerivativesAccess ?? null,
      ...(deps.emailProof ? { emailProof: deps.emailProof } : {}),
      assertOpeningAllowed: async () => {
        this.refuseNewPosition();
      },
      admission: deps.accountAdmission,
      publishPosition: (positionId) => this.publishPositionById(positionId),
      feeRates: matchedOrders?.feeRates ?? null,
      ...(matchedOrders?.slippageCapBps ? { slippageCapBps: matchedOrders.slippageCapBps } : {}),
      assertCollateralCredit: (input) => this.assertMatchedCollateralCredit(input),
      ...(deps.ladder ? { riskTier: (input) => this.riskTierCrossing(input) } : {}),
      ...(matchedOrders?.openInterestLimits ? { openInterest: (input) => this.openInterestRoom(input) } : {}),
    });
  }

  async openInterestRoom(input: {
    userId: string;
    marketId: string;
    symbol: string;
    lotSize: Amount | null;
    excludeOrderId?: string;
  }): Promise<OpenInterestRoom> {
    const limits = this.openInterestLimits ? await this.openInterestLimits(input.marketId) : null;
    if (!limits) {
      const unset = openInterestUnsetRefusal(input.symbol);
      throw new FuturesError(unset.message, unset.code, unset.status);
    }
    const exclude = input.excludeOrderId ? this.sql`AND id <> ${input.excludeOrderId}` : this.sql``;
    const [row] = OpenInterestSumsRow.array().parse(
      await this.sql`
      SELECT
        (SELECT sum(size) FROM trade.positions
          WHERE market_id = ${input.marketId} AND status IN ('open', 'closing'))::text AS market_positions,
        (SELECT sum(qty - filled_qty) FROM trade.futures_orders
          WHERE market_id = ${input.marketId} AND NOT reduce_only
            AND status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown') ${exclude})::text AS market_orders,
        (SELECT sum(size) FROM trade.positions
          WHERE market_id = ${input.marketId} AND user_id = ${input.userId} AND status IN ('open', 'closing'))::text AS account_positions,
        (SELECT sum(qty - filled_qty) FROM trade.futures_orders
          WHERE market_id = ${input.marketId} AND user_id = ${input.userId} AND NOT reduce_only
            AND status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown') ${exclude})::text AS account_orders
    `,
    );
    const sum = (a: string | null | undefined, b: string | null | undefined): Amount =>
      (parseAmount(a ?? '0') + parseAmount(b ?? '0')) as Amount;
    return openInterestRoom({
      limits,
      marketCommitted: sum(row?.market_positions, row?.market_orders),
      accountCommitted: sum(row?.account_positions, row?.account_orders),
      lotSize: input.lotSize,
    });
  }

  async riskTierCrossing(input: {
    userId: string;
    marketId: string;
    symbol: string;
    side: 'long' | 'short';
    qty: Amount;
    mark: Amount;
    excludeOrderId?: string;
    depthNotional?: Amount;
  }): Promise<RiskTierCrossing> {
    const ladder = this.deps.ladder;
    if (!ladder?.policy) {
      throw new FuturesError(
        'the owner has not published the maintenance tiers, so no margin tier can be named',
        'trade.ladder_unset',
        503,
      );
    }
    let depthNotional: Amount | null = input.depthNotional ?? null;
    if (depthNotional === null) {
      try {
        depthNotional = await ladder.depth.depthNotional({ marketId: input.marketId, side: input.side, symbol: input.symbol });
      } catch {
        depthNotional = null;
      }
    }
    if (depthNotional == null || depthNotional <= 0n) {
      throw new FuturesError('the book depth the margin tiers are rated against is unreadable — nothing was held', DEPTH_UNKNOWN, 503);
    }
    const bookSide = input.side === 'long' ? 'buy' : 'sell';
    const [row] = TierExposureRow.array().parse(
      await this.sql`
      SELECT
        (SELECT sum(size) FROM trade.positions
          WHERE user_id = ${input.userId} AND market_id = ${input.marketId} AND side = ${input.side}
            AND status IN ('open', 'closing'))::text AS position,
        (SELECT sum(qty - filled_qty) FROM trade.futures_orders
          WHERE user_id = ${input.userId} AND market_id = ${input.marketId} AND side = ${bookSide} AND NOT reduce_only
            AND status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown')
            ${input.excludeOrderId ? this.sql`AND id <> ${input.excludeOrderId}` : this.sql``})::text AS orders
    `,
    );
    const exposure = parseAmount(row?.position ?? '0') + parseAmount(row?.orders ?? '0');
    return tierCrossing({ policy: ladder.policy, depthNotional, mark: input.mark, exposure: exposure as Amount, qty: input.qty });
  }

  private requireLeverageCap(): Amount {
    if (this.maxLeverage == null || this.maxLeverage <= 0n) {
      throw new FuturesError('listing leverage cap is unset — refusing to invent a production leverage limit', LEVERAGE_CAP_UNSET, 503);
    }
    return this.maxLeverage;
  }

  futuresExposureRefusal(): { code: string; message: string } | null {
    try {
      this.refuseNewPosition();
      return null;
    } catch (err) {
      if (err instanceof FuturesError) return { code: err.code, message: err.message };
      throw err;
    }
  }

  private refuseIfFuturesExposureOff(): void {
    const off: string[] = [];
    if (!readTradePlanes(process.env).futures.enabled) off.push('TRADE_FUTURES_ENABLED');
    if (!publishedFlagOn(process.env.TRADE_FUTURES_JOBS_ENABLED)) off.push('TRADE_FUTURES_JOBS_ENABLED');
    if (off.length === 0) return;
    const verb = off.length === 1 ? 'is' : 'are';
    throw new FuturesError(`futures exposure cannot increase while ${off.join(' and ')} ${verb} off`, 'trade.futures_disabled', 403);
  }

  private refuseNewPosition(): void {
    this.refuseIfFuturesExposureOff();
    if (this.deps.ladder && !this.deps.ladder.policy) {
      throw new FuturesError(
        'the owner has not published the maintenance tiers (TRADE_FUTURES_LADDER_POLICY); no position opens until they do',
        'trade.ladder_unset',
        503,
      );
    }
  }

  async collateralFigures(
    userId: string,
    asset: string,
    db: Sql | TransactionSql = this.sql,
  ): Promise<{
    free: Amount;
    posted: Amount;
    committed: Amount;
    haircutBps: number | null;
    credit: Amount | null;
    buyingPower: Amount | null;
  }> {
    let haircutBps: number | null;
    try {
      haircutBps = requireOwnerHaircutBps(readOwnerHaircutBps());
    } catch {
      haircutBps = null;
    }
    const snapshot = await this.ledger.balances('user', userId);
    const amountOf = (kind: string, purpose: string): Amount => {
      const row = snapshot.find((b) => b.account.assetId === asset && b.account.kind === kind && (b.account.purpose ?? '') === purpose);
      return row && row.amount > 0n ? row.amount : 0n;
    };
    const positions = PositionMarginInitialRow.array().parse(
      await db`
      SELECT id, margin_initial FROM trade.positions
       WHERE user_id = ${userId} AND margin_asset = ${asset} AND status IN ('open', 'closing')
    `,
    );
    const orders = OrderRow.array().parse(
      await db`
      SELECT * FROM trade.futures_orders
       WHERE user_id = ${userId} AND hold_asset = ${asset} AND status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown')
    `,
    );
    const accountOf = (ref: { kind: string; purpose?: string }) => amountOf(ref.kind, ref.purpose ?? '');
    const free = accountOf(userAvailable(userId, asset));
    const potRows = positions.map((row) => accountOf(positionCollateralAccount(userId, asset, row.id)));
    const heldRows = orders.map((row) => accountOf(futuresOrderMarginAccount(userId, asset, row.id)));
    let initial = 0n;
    for (const row of positions) initial += parseAmount(String(row.margin_initial));
    let pots = 0n;
    for (const pot of potRows) pots += pot;
    let held = 0n;
    let promised = 0n;
    orders.forEach((row, n) => {
      const inLedger = heldRows[n]!;
      held += inLedger;
      const fromRow = holdOf(row) - parseAmount(row.applied_amount) - parseAmount(row.fee_charged) - parseAmount(row.released_amount);
      promised += fromRow > inLedger ? fromRow : inLedger;
    });
    const posted = (free + pots + held) as Amount;
    const committed = (initial + promised) as Amount;
    const credit = haircutBps === null ? null : collateralCredit(posted, haircutBps);
    const buyingPower = credit === null ? null : ((credit > committed ? credit - committed : 0n) as Amount);
    return { free, posted, committed, haircutBps, credit, buyingPower };
  }

  private async collateralForCredit(
    userId: string,
    asset: string,
    db: Sql | TransactionSql = this.sql,
  ): Promise<Awaited<ReturnType<PositionService['collateralFigures']>> & { haircutBps: number }> {
    let figures: Awaited<ReturnType<PositionService['collateralFigures']>>;
    try {
      figures = await this.collateralFigures(userId, asset, db);
    } catch (err) {
      if (err instanceof FuturesError) throw err;
      throw new FuturesError('collateral could not be read — refusing with no margin hold', COLLATERAL_UNREADABLE, 503);
    }
    if (figures.haircutBps === null) {
      throw new FuturesError('TRADE_COLLATERAL_HAIRCUT_BPS is unset — refuse rather than invent a haircut', HAIRCUT_UNSET, 400);
    }
    return { ...figures, haircutBps: figures.haircutBps };
  }

  private async lockCollateral(db: TransactionSql, userId: string, asset: string): Promise<void> {
    await db`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.collateral:${userId}:${asset}`}, 0))`;
  }

  private assertHaircutCredit(
    figures: { posted: Amount; committed: Amount; haircutBps: number },
    additional: Amount,
    message?: string,
  ): void {
    const decision = decideOpenCredit({
      postedCash: figures.posted,
      initialMargin: (figures.committed + additional) as Amount,
      haircutBps: figures.haircutBps,
    });
    if (!decision.ok) throw new FuturesError(message ?? decision.reason, HAIRCUT_CREDIT_SHORT, 400);
  }

  private async assertMatchedCollateralCredit(input: { userId: string; asset: string; additionalHold?: Amount }): Promise<void> {
    await this.sql.begin((tx) => this.lockCollateral(tx, input.userId, input.asset));
    const figures = await this.collateralForCredit(input.userId, input.asset);
    this.assertHaircutCredit(
      figures,
      (input.additionalHold ?? 0n) as Amount,
      'posted collateral, after the haircut, is below the margin already committed plus this order’s hold — nothing was held',
    );
  }

  private async claimMarginAdjustment(
    input: { userId: string; symbol: string; positionId?: string },
    adjustment: { id: string; request: string },
    plannedDeltaFor: (row: PositionRow) => Amount | null,
  ): Promise<ClaimedMarginAdjustment> {
    const { id: adjustmentId, request } = adjustment;
    const claimedAt = this.now();
    try {
      return await this.sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL lock_timeout = ${CLOSE_LOCK_TIMEOUT_MS}`);
        const rows = input.positionId
          ? PositionRow.array().parse(
              await tx`
            SELECT p.*, m.symbol, m.contract_size FROM trade.positions p
            JOIN trade.markets m ON m.id = p.market_id
            WHERE p.id = ${input.positionId} AND p.user_id = ${input.userId}
            LIMIT 1 FOR UPDATE OF p
          `,
            )
          : PositionRow.array().parse(
              await tx`
            SELECT p.*, m.symbol, m.contract_size FROM trade.positions p
            JOIN trade.markets m ON m.id = p.market_id
            WHERE p.user_id = ${input.userId} AND m.symbol = ${input.symbol} AND p.status = 'open'
            FOR UPDATE OF p
          `,
            );
        if (rows.length === 0) throw new FuturesError('position not found', 'trade.position_not_found', 404);
        if (rows.length > 1)
          throw new FuturesError(`more than one open position on ${input.symbol} — pass position id`, 'trade.position_ambiguous', 400);
        const row = rows[0]!;
        if (row.symbol !== input.symbol)
          throw new FuturesError(`position is on ${row.symbol}, not ${input.symbol}`, 'trade.symbol_mismatch', 400);
        const [existing] = MarginAdjustmentRow.array().parse(
          await tx`SELECT request_fingerprint, sequence, status, result, created_at, post_attempted_at, planned_delta
          FROM trade.position_margin_adjustments
          WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId}`,
        );
        if (existing) {
          if (existing.request_fingerprint !== request) {
            throw new FuturesError('clientAdjustmentId was already used for a different request', 'trade.idempotency_conflict', 409);
          }
          if (existing.status === 'completed' && existing.result) {
            return { kind: 'completed', result: existing.result };
          }
          return {
            kind: 'pending',
            positionId: row.id,
            sequence: existing.sequence ?? Number(row.margin_adjust_seq) + 1,
            isRetry: true,
            postAttemptedAt: existing.post_attempted_at ?? null,
            plannedDelta: existing.planned_delta != null ? parseAmount(existing.planned_delta) : null,
            createdAt: existing.created_at ?? claimedAt,
          };
        }
        if (row.status !== 'open') throw new FuturesError(`position is ${row.status}`, 'trade.position_not_open', 400);
        if (row.margin_mode !== 'isolated')
          throw new FuturesError('live margin adjustment is isolated-only', 'trade.cross_margin_unsupported', 400);
        if (row.margin_adjust_request !== null) {
          throw new FuturesError('a previous margin adjustment must finish before a different request', MARGIN_ADJUSTMENT_IN_PROGRESS, 409);
        }
        const sequence = Number(row.margin_adjust_seq) + 1;
        const plannedDelta = plannedDeltaFor(row);
        const plannedDeltaStr = plannedDelta !== null ? formatAmount(plannedDelta) : null;
        await tx`INSERT INTO trade.position_margin_adjustments
        (position_id, client_adjustment_id, request_fingerprint, sequence, planned_delta, created_at)
        VALUES (${row.id}, ${adjustmentId}, ${request}, ${sequence}, ${plannedDeltaStr}, ${claimedAt})`;
        await tx`UPDATE trade.positions SET margin_adjust_request = ${adjustmentId}, updated_at = now() WHERE id = ${row.id}`;
        return {
          kind: 'pending',
          positionId: row.id,
          sequence,
          isRetry: false,
          postAttemptedAt: null,
          plannedDelta,
          createdAt: claimedAt,
        };
      });
    } catch (err) {
      if (isLockTimeout(err)) {
        throw new FuturesError(
          'another mutation of this position is already in flight — retry in a moment',
          'trade.close_in_progress',
          409,
        );
      }
      throw err;
    }
  }

  private async abandonMarginAdjustment(
    input: { userId: string; symbol: string; positionId?: string },
    opts: { adjustmentId: string; expectedAttemptAt: Date | null },
  ): Promise<void> {
    await this.sql.begin(async (tx) => {
      const rows = input.positionId
        ? PositionRow.array().parse(
            await tx`
            SELECT p.*, m.symbol, m.contract_size FROM trade.positions p
            JOIN trade.markets m ON m.id = p.market_id
            WHERE p.id = ${input.positionId} AND p.user_id = ${input.userId}
            LIMIT 1 FOR UPDATE OF p
          `,
          )
        : PositionRow.array().parse(
            await tx`
            SELECT p.*, m.symbol, m.contract_size FROM trade.positions p
            JOIN trade.markets m ON m.id = p.market_id
            WHERE p.user_id = ${input.userId} AND m.symbol = ${input.symbol} AND p.status = 'open'
              AND p.margin_adjust_request = ${opts.adjustmentId}
            FOR UPDATE OF p
          `,
          );
      const row = rows[0];
      if (!row || row.margin_adjust_request !== opts.adjustmentId) return;
      const deleted = await tx`
        DELETE FROM trade.position_margin_adjustments
        WHERE position_id = ${row.id}
          AND client_adjustment_id = ${opts.adjustmentId}
          AND status = 'pending'
          AND post_attempted_at IS NOT DISTINCT FROM ${opts.expectedAttemptAt}
        RETURNING position_id
      `;
      if (deleted.length === 0) return;
      await tx`UPDATE trade.positions SET margin_adjust_request = NULL, updated_at = now()
        WHERE id = ${row.id} AND user_id = ${input.userId} AND margin_adjust_request = ${opts.adjustmentId}`;
    });
  }

  private async lockOpenIsolatedPositionForAdjustment(
    tx: TransactionSql,
    input: { userId: string; symbol: string; positionId?: string; crossModeMessage: string },
  ): Promise<PositionRow> {
    await tx.unsafe(`SET LOCAL lock_timeout = ${CLOSE_LOCK_TIMEOUT_MS}`);
    const locked = input.positionId
      ? PositionRow.array().parse(
          await tx`
          SELECT p.*, m.symbol, m.contract_size
          FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id
          WHERE p.id = ${input.positionId} AND p.user_id = ${input.userId}
          LIMIT 1
          FOR UPDATE OF p
        `,
        )
      : PositionRow.array().parse(
          await tx`
          SELECT p.*, m.symbol, m.contract_size
          FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id
          WHERE p.user_id = ${input.userId}
            AND m.symbol = ${input.symbol}
            AND p.status = 'open'
          FOR UPDATE OF p
        `,
        );

    if (input.positionId) {
      if (!locked[0]) throw new FuturesError('position not found', 'trade.position_not_found', 404);
    } else if (locked.length === 0) {
      throw new FuturesError(`no open position on ${input.symbol}`, 'trade.position_not_found', 404);
    } else if (locked.length > 1) {
      throw new FuturesError(`more than one open position on ${input.symbol} — pass position id`, 'trade.position_ambiguous', 400);
    }

    const row = locked[0]!;
    if (row.symbol !== input.symbol) {
      throw new FuturesError(`position is on ${row.symbol}, not ${input.symbol}`, 'trade.symbol_mismatch', 400);
    }
    if (row.status !== 'open') {
      throw new FuturesError(`position is ${row.status}`, 'trade.position_not_open', 400);
    }
    if (row.margin_mode !== 'isolated') {
      throw new FuturesError(input.crossModeMessage, 'trade.cross_margin_unsupported', 400);
    }
    return row;
  }

  private async stampAttemptInTx(
    tx: TransactionSql,
    input: { positionId: string; adjustmentId: string; attemptAt: Date; plannedDelta?: Amount },
  ): Promise<Date> {
    const deltaStr = input.plannedDelta !== undefined ? formatAmount(input.plannedDelta) : null;
    const rows = z
      .object({ post_attempted_at: z.date() })
      .array()
      .parse(
        await tx`
        UPDATE trade.position_margin_adjustments
        SET post_attempted_at = CASE
              WHEN post_attempted_at IS NULL THEN ${input.attemptAt}
              ELSE GREATEST(post_attempted_at + interval '1 microsecond', ${input.attemptAt})
            END,
            planned_delta = COALESCE(planned_delta, ${deltaStr}::numeric)
        WHERE position_id = ${input.positionId}
          AND client_adjustment_id = ${input.adjustmentId}
          AND status = 'pending'
        RETURNING post_attempted_at
      `,
      );
    return rows[0]?.post_attempted_at ?? input.attemptAt;
  }

  private async loadMarginAdjustmentForUpdate(
    tx: TransactionSql,
    key: { positionId: string; adjustmentId: string; request: string },
  ): Promise<MarginAdjustmentRow> {
    const [record] = MarginAdjustmentRow.array().parse(
      await tx`
      SELECT request_fingerprint, sequence, status, result, created_at, post_attempted_at, planned_delta
      FROM trade.position_margin_adjustments
      WHERE position_id = ${key.positionId} AND client_adjustment_id = ${key.adjustmentId}
      FOR UPDATE
    `,
    );
    if (!record || record.request_fingerprint !== key.request) {
      throw new FuturesError('margin adjustment intent is missing or changed', 'trade.idempotency_conflict', 409);
    }
    return record;
  }

  private async lookupBookedMarginAdjustment(
    row: Pick<PositionRow, 'id' | 'user_id' | 'margin_asset'>,
    sequence: number,
    kind: ParsedMarginAdjustment['kind'],
  ): Promise<BookedMarginMovement | null> {
    if (kind === 'add' || kind === 'leverage') {
      const addTx = await this.ledger.getTxByKey(marginAddKey(row, sequence));
      if (addTx) return { direction: 'add', amount: bookedMarginAmount(addTx, row.margin_asset) };
    }
    if (kind === 'release' || kind === 'leverage') {
      const releaseTx = await this.ledger.getTxByKey(marginReleaseKey(row, sequence));
      if (releaseTx) return { direction: 'release', amount: bookedMarginAmount(releaseTx, row.margin_asset) };
    }
    return null;
  }

  private async finalizeBookedMarginAdjustment(
    tx: TransactionSql,
    input: {
      row: PositionRow;
      adjustmentId: string;
      sequence: number;
      parsed: ParsedMarginAdjustment;
      booked: BookedMarginMovement;
    },
  ): Promise<PositionRow> {
    const { row, adjustmentId, sequence, parsed, booked } = input;
    const currentMargin = parseAmount(row.margin_current ?? row.margin_initial);
    const nextMargin =
      booked.direction === 'add' ? currentMargin + booked.amount : currentMargin > booked.amount ? currentMargin - booked.amount : 0n;

    const [updated] =
      parsed.kind === 'leverage'
        ? PositionRow.array().parse(
            await tx`
            UPDATE trade.positions p
            SET leverage = ${formatAmount(parsed.leverage)},
                margin_initial = ${formatAmount(
                  initialMargin({
                    size: parseAmount(row.size),
                    entryPrice: parseAmount(row.entry_price),
                    leverage: parsed.leverage,
                  }),
                )},
                margin_current = ${formatAmount(nextMargin)},
                margin_adjust_seq = GREATEST(margin_adjust_seq, ${sequence}),
                margin_adjust_request = NULL,
                updated_at = now()
            FROM trade.markets m
            WHERE p.id = ${row.id}
              AND p.user_id = ${row.user_id}
              AND p.status = 'open'
              AND m.id = p.market_id
            RETURNING p.*, m.symbol, m.contract_size
          `,
          )
        : PositionRow.array().parse(
            await tx`
            UPDATE trade.positions p
            SET margin_current = ${formatAmount(nextMargin)},
                margin_adjust_seq = GREATEST(margin_adjust_seq, ${sequence}),
                margin_adjust_request = NULL,
                updated_at = now()
            FROM trade.markets m
            WHERE p.id = ${row.id}
              AND p.user_id = ${row.user_id}
              AND p.status = 'open'
              AND m.id = p.market_id
            RETURNING p.*, m.symbol, m.contract_size
          `,
          );
    if (!updated) {
      throw new FuturesError('position changed underneath this margin adjustment', 'trade.position_not_open', 409);
    }
    const result = presentPosition(updated);
    await tx`UPDATE trade.position_margin_adjustments
      SET status = 'completed', result = ${tx.json(result)}, completed_at = now()
      WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId} AND status = 'pending'`;
    return updated;
  }

  static reconcileIntervalMs(liqIntervalMs: number): number {
    return Math.min(liqIntervalMs, 15_000);
  }

  async reconcilePendingMarginAdjustments(batchSize = 200): Promise<MarginAdjustmentReconcileResult> {
    const completed: { positionId: string; adjustmentId: string }[] = [];
    const released: { positionId: string; adjustmentId: string }[] = [];
    const stillPending: { positionId: string; adjustmentId: string }[] = [];
    const errored: { positionId: string; adjustmentId: string; message: string }[] = [];
    let examined = 0;
    let cursor: { attemptAt: Date; positionId: string; adjustmentId: string } | null = null;

    while (true) {
      const pending = PendingMarginAdjustmentKeyRow.array().parse(
        cursor === null
          ? await this.sql`
              SELECT position_id, client_adjustment_id, COALESCE(post_attempted_at, created_at) AS attempt_at
              FROM trade.position_margin_adjustments
              WHERE status = 'pending'
              ORDER BY COALESCE(post_attempted_at, created_at) ASC, position_id ASC, client_adjustment_id ASC
              LIMIT ${batchSize}
            `
          : await this.sql`
              SELECT position_id, client_adjustment_id, COALESCE(post_attempted_at, created_at) AS attempt_at
              FROM trade.position_margin_adjustments
              WHERE status = 'pending'
                AND (COALESCE(post_attempted_at, created_at), position_id, client_adjustment_id)
                    > (${cursor.attemptAt}, ${cursor.positionId}::uuid, ${cursor.adjustmentId})
              ORDER BY COALESCE(post_attempted_at, created_at) ASC, position_id ASC, client_adjustment_id ASC
              LIMIT ${batchSize}
            `,
      );
      if (pending.length === 0) break;
      examined += pending.length;

      for (const item of pending) {
        try {
          const res = await this.sql.begin(async (tx) => {
            const [row] = PositionRow.array().parse(
              await tx`
              SELECT p.*, m.symbol, m.contract_size
              FROM trade.positions p
              JOIN trade.markets m ON m.id = p.market_id
              WHERE p.id = ${item.position_id}
              FOR UPDATE OF p SKIP LOCKED
            `,
            );
            if (!row) return { outcome: 'skipped' as const };
            const [record] = MarginAdjustmentRow.array().parse(
              await tx`
              SELECT request_fingerprint, sequence, status, result, created_at, post_attempted_at, planned_delta
              FROM trade.position_margin_adjustments
              WHERE position_id = ${item.position_id}
                AND client_adjustment_id = ${item.client_adjustment_id}
                AND status = 'pending'
              FOR UPDATE SKIP LOCKED
            `,
            );
            if (!record) return { outcome: 'skipped' as const };
            const parsed = parseMarginAdjustmentFingerprint(record.request_fingerprint);
            if (!parsed) {
              throw new Error(`unrecognised margin adjustment fingerprint "${record.request_fingerprint}"`);
            }
            const seq = record.sequence ?? Number(row.margin_adjust_seq) + 1;
            const lookupStartedAt = this.now();
            const booked = await this.lookupBookedMarginAdjustment(row, seq, parsed.kind);
            if (booked) {
              if (row.status !== 'open') {
                throw new Error(`booked margin adjustment ${item.client_adjustment_id} on non-open position ${row.id} (${row.status})`);
              }
              const updated = await this.finalizeBookedMarginAdjustment(tx, {
                row,
                adjustmentId: item.client_adjustment_id,
                sequence: seq,
                parsed,
                booked,
              });
              return { outcome: 'completed' as const, updated };
            }
            const lastAttempt = record.post_attempted_at ?? record.created_at ?? lookupStartedAt;
            if (lookupStartedAt.getTime() - lastAttempt.getTime() < POST_IN_FLIGHT_BOUND_SECONDS * 1000) {
              return { outcome: 'stillPending' as const };
            }
            await tx`DELETE FROM trade.position_margin_adjustments
              WHERE position_id = ${row.id} AND client_adjustment_id = ${item.client_adjustment_id} AND status = 'pending'`;
            await tx`UPDATE trade.positions SET margin_adjust_request = NULL, updated_at = now()
              WHERE id = ${row.id} AND margin_adjust_request = ${item.client_adjustment_id}`;
            return { outcome: 'released' as const };
          });

          if (res.outcome === 'completed') {
            await this.publishPositionUpdated(res.updated);
            completed.push({ positionId: item.position_id, adjustmentId: item.client_adjustment_id });
          } else if (res.outcome === 'released') {
            released.push({ positionId: item.position_id, adjustmentId: item.client_adjustment_id });
          } else if (res.outcome === 'stillPending') {
            stillPending.push({ positionId: item.position_id, adjustmentId: item.client_adjustment_id });
          }
        } catch (err) {
          errored.push({
            positionId: item.position_id,
            adjustmentId: item.client_adjustment_id,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (pending.length < batchSize) break;
      const last = pending.at(-1);
      if (!last) break;
      cursor = { attemptAt: last.attempt_at, positionId: last.position_id, adjustmentId: last.client_adjustment_id };
    }

    return { examined, completed, released, stillPending, errored };
  }

  private async assertLiquidationHold(
    tx: TransactionSql,
    positionId: string,
    operation: 'close' | 'reduce_margin' | 'set_leverage' | 'add_margin',
  ): Promise<void> {
    const [pendingFill] = OneRow.array().parse(
      await tx`
      SELECT 1 AS n FROM trade.futures_order_fills WHERE position_id = ${positionId} AND state = 'pending' LIMIT 1
    `,
    );
    if (pendingFill) {
      throw new FuturesError(
        'a matched fill on this position is still being recorded — retry in a moment',
        'trade.futures_fill_in_progress',
        409,
      );
    }
    const [hold] = LiquidationHoldRow.array().parse(
      await tx`
      SELECT
        (SELECT r.kind FROM trade.liquidation_rungs r
          WHERE r.position_id = ${positionId} AND r.state IN ('planned', 'posted') LIMIT 1) AS live_kind,
        EXISTS (SELECT 1 FROM trade.futures_adl_pairs q
          WHERE q.state = 'planned' AND (q.bankrupt_position_id = ${positionId} OR q.candidate_position_id = ${positionId})) AS adl_planned,
        EXISTS (SELECT 1 FROM trade.funding_period_membership m
          WHERE ${positionId}::text = ANY(m.member_position_ids)
            AND NOT EXISTS (SELECT 1 FROM trade.funding_periods fp WHERE fp.period_id = m.period_id)) AS funding_in_progress,
        (SELECT r.state FROM trade.liquidation_rungs r
          WHERE r.position_id = ${positionId} ORDER BY r.created_at DESC, r.rung_id DESC LIMIT 1) AS latest_state,
        EXISTS (SELECT 1 FROM trade.liquidation_attempts a WHERE a.liquidation_id = ${defaultLiquidationId(positionId)}) AS claimed
    `,
    );
    if (!hold) return;
    if (operation !== 'add_margin' && hold.funding_in_progress) {
      throw new FuturesError('a funding settlement of this position is in progress — retry in a moment', 'trade.funding_in_progress', 409);
    }
    if (hold.adl_planned) {
      throw new FuturesError('an ADL reduction of this position is in progress — retry in a moment', LIQUIDATION_IN_PROGRESS, 409, {
        addMarginAllowed: false,
      });
    }
    if (hold.live_kind !== null && !(operation === 'add_margin' && hold.live_kind === 'partial')) {
      throw new FuturesError(
        `a liquidation of this position is in progress (${hold.live_kind} rung) — retry in a moment`,
        LIQUIDATION_IN_PROGRESS,
        409,
        { rung: hold.live_kind, addMarginAllowed: hold.live_kind === 'partial' },
      );
    }
    if (operation !== 'add_margin' && (hold.latest_state === 'abandoned' || hold.claimed)) {
      throw new FuturesError(
        'this position is under review after a liquidation that could not be reconciled — only adding margin is allowed until support resolves it',
        POSITION_UNDER_REVIEW,
        409,
      );
    }
    if (operation === 'reduce_margin' || operation === 'set_leverage') {
      const [resting] = OneRow.array().parse(
        await tx`
        SELECT 1 AS n FROM trade.futures_orders
         WHERE position_id = ${positionId} AND reduce_only
           AND (status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown')
                OR (status = 'cancelled' AND COALESCE(engine_filled_qty, qty) > filled_qty))
         LIMIT 1
      `,
      );
      if (resting) {
        throw new FuturesError(
          'this position has reduce-only orders that may still fill — cancel them before taking margin out or changing leverage',
          FUTURES_REDUCE_ORDERS_RESTING,
          409,
        );
      }
    }
  }

  private assertNoPendingMarginAdjustment(row: PositionRow): void {
    if (row.margin_adjust_request === null || row.margin_adjust_request === undefined) return;
    throw new FuturesError(
      'a margin adjustment on this position has not finished — repeat it with the same clientAdjustmentId, then close',
      MARGIN_ADJUSTMENT_IN_PROGRESS,
      409,
    );
  }

  private async wouldBeLiquidatable(row: PositionRow, margin: Amount, markPrice: Amount, gateId: string): Promise<boolean> {
    const position = {
      positionId: row.id,
      userId: row.user_id,
      side: row.side,
      size: parseAmount(row.size),
      entryPrice: parseAmount(row.entry_price),
      margin,
      marginAsset: row.margin_asset,
    };
    const ladder = this.deps.ladder;
    if (ladder?.policy) {
      const depthNotional = await ladder.depth
        .depthNotional({ marketId: row.market_id, side: row.side, symbol: row.symbol })
        .catch(() => null);
      if (depthNotional == null || depthNotional <= 0n) {
        throw new FuturesError(
          `no readable ${row.side === 'long' ? 'bid' : 'ask'} depth to rate this position against — refusing to release margin blind`,
          'trade.depth_unknown',
          503,
        );
      }
      try {
        return planLadderRung({ position, markPrice, depthNotional, policy: ladder.policy }).action === 'liquidate';
      } catch (err) {
        if (err instanceof FuturesLadderError) throw new FuturesError(err.message, err.code, 503);
        throw err;
      }
    }
    return planLiquidation({ liquidationId: gateId, position, markPrice: formatAmount(markPrice) }).liquidate;
  }

  private async tryMarkForMarking(
    marketId: string,
    symbol: string,
    at: Date,
    authorisesSize: Amount | null,
  ): Promise<{ ok: true; mark: FuturesQuotedMark } | { ok: false; reason: ClosingReason; detail: string }> {
    const request: MarkRequest = { marketId, symbol, at, ...(authorisesSize != null ? { authorisesSize } : {}) };
    if (!this.deps.marks.quote) {
      return {
        ok: false,
        reason: 'trade.mark_missing',
        detail: `${marketId}: mark source has no labelled quote() — refuse inventing quality from bare markPrice`,
      };
    }
    const quoted = await this.deps.marks.quote(request);

    if (!quoted) {
      return { ok: false, reason: 'trade.mark_missing', detail: markMissing(marketId).reason! };
    }
    const check = acceptableForMarking(quoted, at, this.markPolicy);
    if (!check.ok) {
      return {
        ok: false,
        reason: check.code === 'trade.mark_missing' ? 'trade.mark_missing' : 'trade.mark_unusable',
        detail: check.reason ?? 'mark unusable',
      };
    }
    return { ok: true, mark: quoted };
  }

  private async markFor(marketId: string, symbol: string, at: Date, authorisesSize: Amount | null): Promise<FuturesQuotedMark> {
    const got = await this.tryMarkForMarking(marketId, symbol, at, authorisesSize);
    if (!got.ok) {
      throw new FuturesError(
        got.reason === 'trade.mark_missing' ? got.detail : `Refusing to value this position — ${got.detail}`,
        got.reason,
        503,
      );
    }
    const entry = acceptableForEntry(got.mark, at, this.markPolicy);
    if (!entry.ok) {
      throw new FuturesError(
        entry.code === 'trade.mark_missing' ? (entry.reason ?? 'mark missing') : `Refusing to value this position — ${entry.reason}`,
        entry.code ?? 'trade.mark_unusable',
        503,
      );
    }
    return got.mark;
  }

  private requirePayoutGrade(mark: FuturesQuotedMark, previous: PreviousMark, at: Date): void {
    const check = acceptableForLiquidation(mark, breakerBasis(previous), at, this.markPolicy);
    if (!check.ok) {
      throw new FuturesError(`Refusing to pay realised profit on this mark — ${check.reason}`, check.code ?? 'trade.mark_unusable', 503);
    }
  }

  async placeMatchedOrder(principal: Principal, input: PlaceMatchedOrderInput, context: { readonly region?: string | null } = {}) {
    return this.matched.place(principal, input, context);
  }

  async placeMatchedOnInstruction(input: PlaceMatchedOrderInput, instructionId: string) {
    return this.matched.placeOnInstruction(input, instructionId);
  }

  async placeMatchedSplit(principal: Principal, input: PlaceMatchedOrderInput, context: { readonly region?: string | null } = {}) {
    return this.matched.placeSplit(principal, input, context);
  }

  async listMatchedOrders(userId: string, input: FuturesOrderQuery) {
    return this.matched.listForUser(userId, input);
  }

  async getMatchedOrder(userId: string, orderId: string) {
    return this.matched.getForUser(userId, orderId);
  }

  async cancelMatchedOrder(principal: Principal, orderId: string) {
    return this.matched.cancel(principal, orderId);
  }

  async retryWaitingMatchedFills(limit: number) {
    return this.matched.retryWaitingFills(limit);
  }

  get matchedLiquidation() {
    return this.matched.liquidationPort;
  }

  async cancelMatchedOrdersOutsideBand() {
    return this.matched.cancelOutsideBand();
  }

  get matchedFills(): {
    settle(fill: MatchedFillEvent): Promise<void>;
    releaseCancelled(orderId: string, remainingQty: string): Promise<boolean>;
    ownsFill(fill: { makerOrderId: string; takerOrderId: string }): Promise<boolean>;
  } {
    return {
      settle: async (fill) => {
        await this.matched.settleFillOrWait(fill);
      },
      releaseCancelled: (orderId, remainingQty) => this.matched.releaseEngineCancellation(orderId, remainingQty),
      ownsFill: (fill) => this.matched.ownsFill(fill),
    };
  }

  private async publishPositionById(positionId: string): Promise<void> {
    const [row] = PositionRow.array().parse(
      await this.sql`
      SELECT p.*, m.symbol, m.contract_size
      FROM trade.positions p
      JOIN trade.markets m ON m.id = p.market_id
      WHERE p.id = ${positionId}
    `,
    );
    if (row) await this.publishPositionUpdated(row);
  }

  async listOpen(userId: string, symbol?: string, clientOpenId?: string): Promise<Position[]> {
    const openId = clientOpenId === undefined ? null : clientOpenId;
    const rows = symbol
      ? PositionRow.array().parse(
          await this.sql`
          SELECT p.*, m.symbol, m.contract_size
          FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id
          WHERE p.user_id = ${userId}
            AND p.status IN ('open', 'closing')
            AND m.symbol = ${symbol}
            AND (${openId}::text IS NULL OR p.client_open_id = ${openId})
          ORDER BY p.opened_at DESC
        `,
        )
      : PositionRow.array().parse(
          await this.sql`
          SELECT p.*, m.symbol, m.contract_size
          FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id
          WHERE p.user_id = ${userId}
            AND p.status IN ('open', 'closing')
            AND (${openId}::text IS NULL OR p.client_open_id = ${openId})
          ORDER BY p.opened_at DESC
        `,
        );
    const figures = await this.matchedFigures(rows);
    return Promise.all(rows.map((row) => this.presentListed(row, figures.get(row.id))));
  }

  async listClosed(userId: string, input: { symbol?: string; limit: number; sinceMs?: number }): Promise<Position[]> {
    const limit = publishedListClosedLimit(input?.limit);
    const sinceDate = input.sinceMs !== undefined ? new Date(input.sinceMs) : undefined;
    const symbol = input.symbol?.trim() || undefined;
    const rows =
      symbol && sinceDate
        ? PositionRow.array().parse(
            await this.sql`
            SELECT p.*, m.symbol, m.contract_size
            FROM trade.positions p
            JOIN trade.markets m ON m.id = p.market_id
            WHERE p.user_id = ${userId}
              AND p.status IN ('closed', 'liquidated')
              AND m.symbol = ${symbol}
              AND COALESCE(p.closed_at, p.opened_at) >= ${sinceDate}
            ORDER BY COALESCE(p.closed_at, p.opened_at) DESC
            LIMIT ${limit}
          `,
          )
        : symbol
          ? PositionRow.array().parse(
              await this.sql`
              SELECT p.*, m.symbol, m.contract_size
              FROM trade.positions p
              JOIN trade.markets m ON m.id = p.market_id
              WHERE p.user_id = ${userId}
                AND p.status IN ('closed', 'liquidated')
                AND m.symbol = ${symbol}
              ORDER BY COALESCE(p.closed_at, p.opened_at) DESC
              LIMIT ${limit}
            `,
            )
          : sinceDate
            ? PositionRow.array().parse(
                await this.sql`
                SELECT p.*, m.symbol, m.contract_size
                FROM trade.positions p
                JOIN trade.markets m ON m.id = p.market_id
                WHERE p.user_id = ${userId}
                  AND p.status IN ('closed', 'liquidated')
                  AND COALESCE(p.closed_at, p.opened_at) >= ${sinceDate}
                ORDER BY COALESCE(p.closed_at, p.opened_at) DESC
                LIMIT ${limit}
              `,
              )
            : PositionRow.array().parse(
                await this.sql`
                SELECT p.*, m.symbol, m.contract_size
                FROM trade.positions p
                JOIN trade.markets m ON m.id = p.market_id
                WHERE p.user_id = ${userId}
                  AND p.status IN ('closed', 'liquidated')
                ORDER BY COALESCE(p.closed_at, p.opened_at) DESC
                LIMIT ${limit}
              `,
              );
    const figures = await this.matchedFigures(rows);
    return Promise.all(rows.map((row) => this.presentListed(row, figures.get(row.id))));
  }

  private async matchedFigures(rows: readonly PositionRow[]): Promise<Map<string, PresentExtras>> {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return new Map();
    const sums = FillSumsRow.array().parse(
      await this.sql`
      SELECT position_id::text AS position_id,
             (CASE WHEN count(*) FILTER (WHERE kind = 'reduce') = count(realized_pnl) FILTER (WHERE kind = 'reduce')
                   THEN sum(realized_pnl) FILTER (WHERE kind = 'reduce') END)::text AS realized,
             (sum(qty) FILTER (WHERE kind = 'reduce'))::text AS closed,
             (sum(qty) FILTER (WHERE kind = 'open'))::text AS opened,
             sum(fee)::text AS fees
      FROM trade.futures_order_fills
      WHERE state = 'applied' AND position_id IN ${this.sql(ids)}
      GROUP BY position_id
    `,
    );
    const byId = new Map(sums.map((row) => [row.position_id, row]));
    const atMark = await this.partialClosesAtMark(rows.filter((row) => row.status === 'closed' && !byId.has(row.id)));
    const out = new Map<string, PresentExtras>();
    for (const row of rows) {
      const sum = byId.get(row.id);
      if (!sum) {
        const partials = atMark.get(row.id);
        out.set(row.id, partials ? { fees: null, ...closedAtMarkFigures(row, partials) } : { fees: null });
        continue;
      }
      const extras: { fees: string; realizedPnl?: string | null; closedSize?: string } = { fees: formatAmount(parseAmount(sum.fees)) };
      if (row.status === 'closed' && sum.closed != null) {
        if (sum.opened != null && parseAmount(sum.closed) === parseAmount(sum.opened)) {
          extras.realizedPnl = sum.realized == null ? null : formatAmount(parseAmount(sum.realized));
          extras.closedSize = formatAmount(parseAmount(sum.closed));
        } else {
          extras.realizedPnl = null;
          extras.closedSize = formatAmount(parseAmount(sum.closed));
        }
      }
      out.set(row.id, extras);
    }
    return out;
  }

  private async partialClosesAtMark(rows: readonly PositionRow[]): Promise<Map<string, PartialCloseAtMark[]>> {
    const out = new Map<string, PartialCloseAtMark[]>();
    if (rows.length === 0) return out;
    const found = PartialCloseRow.array().parse(
      await this.sql`
      SELECT position_id::text AS position_id, quantity::text AS quantity, result->>'realizedPnl' AS realized
      FROM trade.position_close_intents
      WHERE position_id IN ${this.sql(rows.map((row) => row.id))} AND result->>'status' IS DISTINCT FROM 'closed'
    `,
    );
    for (const row of found) {
      const list = out.get(row.position_id) ?? [];
      list.push({ quantity: row.quantity, realized: row.realized });
      out.set(row.position_id, list);
    }
    return out;
  }

  async get(userId: string, positionId: string): Promise<Position> {
    const id = positionId.trim();
    if (!id) {
      throw new FuturesError('position id is required', 'trade.bad_request', 400);
    }
    const row = await this.ownRow(userId, id);
    const figures = await this.matchedFigures([row]);
    return this.presentListed(row, figures.get(row.id));
  }

  private async ownRow(userId: string, id: string): Promise<PositionRow> {
    const [row] = PositionRow.array().parse(
      await this.sql`
      SELECT p.*, m.symbol, m.contract_size
      FROM trade.positions p
      JOIN trade.markets m ON m.id = p.market_id
      WHERE p.id = ${id} AND p.user_id = ${userId}
      LIMIT 1
    `,
    );
    if (!row) throw new FuturesError('position not found', 'trade.position_not_found', 404);
    return row;
  }

  async riskStopFigures(userId: string, positionId: string, level: Amount | null): Promise<RiskStopFigures> {
    const id = positionId.trim();
    if (!id) throw new FuturesError('position id is required', 'trade.bad_request', 400);
    const row = await this.ownRow(userId, id);
    const figures = await this.matchedFigures([row]);
    const position = await this.presentListed(row, figures.get(row.id));
    const base = {
      positionId: row.id,
      userId: row.user_id,
      marketId: row.market_id,
      symbol: row.symbol,
      side: row.side,
      status: row.status,
      marginMode: row.margin_mode,
      size: parseAmount(row.size),
      markPrice: position.markPrice == null ? null : String(position.markPrice),
      liquidationPrice: position.liquidationPrice == null ? null : String(position.liquidationPrice),
    };
    const maintenance = position.maintenanceMargin;
    const collateral = position.collateral;
    const unrealized = position.unrealizedPnl;
    let marginRatio: Amount | null = null;
    let ratioReason: string | null = null;
    if (maintenance == null || collateral == null || unrealized == null) {
      ratioReason =
        (maintenance == null ? position.fieldReasons?.maintenanceMargin : undefined) ??
        (unrealized == null ? position.fieldReasons?.unrealizedPnl : undefined) ??
        'missing_input';
    } else {
      const equity = parseAmount(String(collateral)) + parseAmount(String(unrealized));
      if (equity <= 0n) ratioReason = 'equity_not_positive';
      else marginRatio = (parseAmount(String(maintenance)) * LEDGER_SCALE) / equity;
    }
    let stopPrice: Amount | null = null;
    let stopPriceReason: string | null = null;
    if (level !== null) {
      const priced = await this.priceAtLevel(row, level);
      stopPrice = priced.price;
      stopPriceReason = priced.reason;
    }
    return { ...base, marginRatio, ratioReason, stopPrice, stopPriceReason };
  }

  private async priceAtLevel(row: PositionRow, level: Amount): Promise<{ price: Amount | null; reason: string | null }> {
    const ladder = this.deps.ladder;
    if (!ladder?.policy) return { price: null, reason: 'maintenance_policy_unset' };
    let depthNotional: Amount | null;
    try {
      depthNotional = await ladder.depth.depthNotional({ marketId: row.market_id, side: row.side, symbol: row.symbol });
    } catch (err) {
      if (err instanceof FuturesLadderError) return { price: null, reason: err.code };
      return { price: null, reason: 'depth_unknown' };
    }
    if (depthNotional == null || depthNotional <= 0n) return { price: null, reason: 'depth_unknown' };
    try {
      const priced = liquidationPriceFor({
        side: row.side,
        size: parseAmount(row.size),
        entryPrice: parseAmount(row.entry_price),
        margin: parseAmount(row.margin_current ?? row.margin_initial),
        depthNotional,
        policy: ladder.policy,
        level,
      });
      return priced.price === null ? { price: null, reason: priced.reason } : { price: priced.price, reason: null };
    } catch (err) {
      if (err instanceof FuturesLadderError) return { price: null, reason: err.code };
      throw err;
    }
  }

  async open(input: OpenPositionInput, principal?: Principal, context: { readonly region?: string | null } = {}): Promise<Position> {
    if (this.matched.matchingEnabled) {
      if (input.reduceOnly === true) this.refuseCloseAtMark();
      throw new FuturesError(
        'opening at the mark is retired while futures orders go through the matching engine — place a matched order',
        'trade.futures_open_at_mark_retired',
        409,
      );
    }
    if (input.reduceOnly === true) return this.reduceOnlyOpen(input);
    if (this.deps.profitSource == null) {
      throw new FuturesError(`Futures is not open on this deployment — ${PROFIT_SOURCE_UNCONFIGURED}`, 'trade.futures_unconfigured', 403);
    }

    const clientOpenId = input.clientOpenId?.trim() ?? '';
    if (clientOpenId.length === 0 || clientOpenId.length > 64) {
      throw new FuturesError(
        'clientOpenId is required (1–64 chars) — omit would double-lock margin on retry',
        'trade.client_open_id_required',
        400,
      );
    }

    const market = MarketRow.array().parse(
      await this.sql`
      SELECT id, symbol, kind, status, base_asset, quote_asset, lot_size,
             futures_contract_style, futures_expiry_at, futures_settlement_fixing
      FROM trade.markets
      WHERE symbol = ${input.symbol}
      LIMIT 1
    `,
    );
    const m = market[0];
    if (!m) throw new FuturesError(`unknown market ${input.symbol}`, 'trade.market_not_found', 404);
    const positionId = positionIdFor(input.userId, m.id, clientOpenId);
    const businessId = `position:${positionId}`;
    const original = await this.deps.accountAdmission?.original(input.userId, businessId);
    if (original) {
      const evidence = original.payload as Record<string, unknown>;
      if (canonicalPayload(evidence.request) !== canonicalPayload(businessPayload(input)))
        throw new TradingControlError('operation.conflict');
      if (!principal || principal.userId !== input.userId || !this.deps.accountAdmission)
        throw new TradingControlError('auth.credential_denied');
      await this.deps.accountAdmission.admit(principal, 'order.place', businessId, evidence);
      return this.executeAdmittedPosition(input, evidence);
    }
    await assertEmailProved(this.deps.emailProof, input.userId);

    if (this.deps.assertDerivativesAccess) {
      await this.deps.assertDerivativesAccess({
        userId: input.userId,
        tier: principal?.tier ?? null,
        region: context.region ?? null,
      });
    }

    this.refuseNewPosition();

    if (m.kind !== 'futures') {
      throw new FuturesError(`market ${input.symbol} is ${m.kind}, not futures`, 'trade.not_futures_market', 400);
    }
    if (m.status !== 'active') {
      throw new FuturesError(`market ${input.symbol} is ${m.status}`, 'trade.market_not_tradable', 400);
    }
    try {
      assertDatedFuturesTradable(
        {
          kind: 'futures',
          symbol: m.symbol,
          futuresContractStyle: m.futures_contract_style,
          futuresExpiryAt: m.futures_expiry_at,
          futuresSettlementFixing: m.futures_settlement_fixing,
        },
        { now: new Date() },
      );
    } catch (err) {
      if (err instanceof TradeError) {
        throw new FuturesError(err.message, err.code, err.code === 'trade.dated_futures_expired' ? 403 : 400);
      }
      throw err;
    }

    const leverageCheck = checkLeverage(input.leverage, this.requireLeverageCap());
    if (!leverageCheck.ok) {
      throw new FuturesError(leverageCheck.reason ?? 'leverage refused', leverageCheck.code ?? 'trade.leverage_invalid', 400);
    }

    if (input.size <= 0n) {
      throw new FuturesError(`size must be greater than zero, got ${formatAmount(input.size)}`, 'trade.size_invalid', 400);
    }

    const at = this.now();
    const mark = await this.markFor(m.id, m.symbol, at, input.size);
    const entryPrice = mark.price;

    const modeCheck = checkMarginModeForFuturesOpen(input.marginMode);
    if (!modeCheck.ok) {
      throw new FuturesError(modeCheck.reason, modeCheck.code, 400);
    }
    const collateralCheck = checkCollateralClassForMargin(input.collateralClass);
    if (!collateralCheck.ok) {
      throw new FuturesError(collateralCheck.reason, collateralCheck.code, 400);
    }

    const leverage = input.leverage;
    const marginMode = input.marginMode ?? 'isolated';
    const margin = initialMargin({
      size: input.size,
      entryPrice,
      leverage,
    });
    this.assertHaircutCredit(await this.collateralForCredit(input.userId, m.quote_asset), margin);
    if (!principal || principal.userId !== input.userId) throw new TradingControlError('auth.credential_denied');
    if (!this.deps.accountAdmission) throw new TradingControlError('authority.unavailable');
    const limitRefusal = await checkOpenAdmission({
      sql: this.sql,
      userId: input.userId,
      marketId: m.id,
      quoteAsset: m.quote_asset,
      side: input.side,
      size: input.size,
      entryPrice,
      positionMode: (input as { positionMode?: unknown }).positionMode,
      markFor: async (marketId, symbol) => (await this.markFor(marketId, symbol, at, null)).price,
    });
    if (limitRefusal)
      throw new FuturesError(
        limitRefusal.message,
        limitRefusal.code,
        limitRefusal.code.endsWith('_unset') ? 400 : PRETRADE_LIMIT_HTTP_STATUS,
      );
    if (this.openInterestLimits) {
      const room = await this.openInterestRoom({
        userId: input.userId,
        marketId: m.id,
        symbol: m.symbol,
        lotSize: m.lot_size == null ? null : parseAmount(m.lot_size),
      });
      const over = openInterestRefusal(room, input.size, String(m.base_asset));
      if (over) throw new FuturesError(over.message, over.code, over.status);
    }
    const evidence = businessPayload({
      request: input,
      market: { id: m.id, symbol: m.symbol, quote_asset: m.quote_asset },
      positionId,
      entryPrice,
      leverage,
      marginMode,
      margin,
      at,
    });
    await this.deps.accountAdmission.admit(principal, 'order.place', businessId, evidence);
    return this.executeAdmittedPosition(input, evidence);
  }

  private async executeAdmittedPosition(input: OpenPositionInput, evidence: Record<string, unknown>): Promise<Position> {
    const m = evidence.market as { id: string; symbol: string; quote_asset: string };
    const positionId = String(evidence.positionId);
    const entryPrice = parseAmount(String(evidence.entryPrice));
    const leverage = parseAmount(String(evidence.leverage));
    const marginMode = String(evidence.marginMode);
    const margin = parseAmount(String(evidence.margin));
    const at = new Date(String(evidence.at));
    const [existing] = PositionRow.array().parse(
      await this.sql`SELECT p.*, m.symbol, m.contract_size FROM trade.positions p
      JOIN trade.markets m ON m.id = p.market_id WHERE p.id = ${positionId} AND p.user_id = ${input.userId}`,
    );
    if (existing) return this.presentListed(existing);
    await this.sql`
      INSERT INTO trade.futures_open_requests (user_id, market_id, client_open_id, reduce_only)
      VALUES (${input.userId}, ${m.id}, ${input.clientOpenId}, false)
      ON CONFLICT (user_id, market_id, client_open_id) DO NOTHING
    `;
    const result = await claimRow(this.sql, {
      lock: (tx) => tx`
        SELECT outcome FROM trade.futures_open_requests
        WHERE user_id = ${input.userId} AND market_id = ${m.id} AND client_open_id = ${input.clientOpenId}
          AND reduce_only = false
        FOR UPDATE
      `,
      decide: async (rows, tx) => {
        const [already] = PositionRow.array().parse(
          await tx`SELECT p.*, m.symbol, m.contract_size FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id WHERE p.id = ${positionId} AND p.user_id = ${input.userId}`,
        );
        if (already) return { kind: 'existing' as const, row: already };
        const [rolledBack] = OpenOutcomeRow.array().parse(rows);
        if (rolledBack?.outcome?.code === OPEN_ROLLED_BACK) {
          return { kind: 'rolled_back_replay' as const };
        }
        await this.ledger.postRecipe(
          futuresLockCall({
            positionId,
            userId: input.userId,
            assetId: m.quote_asset,
            amount: margin,
          }),
        );
        try {
          await tx.savepoint(async (sp) => {
            await sp`
              INSERT INTO trade.positions (
                id, user_id, market_id, side, status, margin_mode,
                size, entry_price, leverage, margin_initial, margin_current, margin_asset, funding_paid,
                accepted_mark, accepted_mark_at, client_open_id
              ) VALUES (
                ${positionId},
                ${input.userId},
                ${m.id},
                ${input.side},
                'open',
                ${marginMode},
                ${formatAmount(input.size)},
                ${formatAmount(entryPrice)},
                ${formatAmount(leverage)},
                ${formatAmount(margin)},
                ${formatAmount(margin)},
                ${m.quote_asset},
                '0',
                ${formatAmount(entryPrice)},
                ${at},
                ${input.clientOpenId}
              )
            `;
          });
        } catch (err) {
          const [raced] = PositionRow.array().parse(
            await tx`
              SELECT p.*, m.symbol, m.contract_size
              FROM trade.positions p
              JOIN trade.markets m ON m.id = p.market_id
              WHERE p.id = ${positionId}
              LIMIT 1
            `,
          );
          if (raced) return { kind: 'existing' as const, row: raced };
          await tx`
            UPDATE trade.futures_open_requests
            SET outcome = ${this.sql.json({ refused: true, code: OPEN_ROLLED_BACK, message: 'open rolled back' } as never)}
            WHERE user_id = ${input.userId} AND market_id = ${m.id} AND client_open_id = ${input.clientOpenId}
              AND outcome IS NULL AND reduce_only = false
          `;
          return { kind: 'rolled_back' as const, err };
        }
        const [row] = PositionRow.array().parse(
          await tx`
            SELECT p.*, m.symbol, m.contract_size
            FROM trade.positions p
            JOIN trade.markets m ON m.id = p.market_id
            WHERE p.id = ${positionId}
          `,
        );
        if (!row) throw new Error(`position ${positionId} missing after insert`);
        return { kind: 'opened' as const, row };
      },
    });
    if (result.kind === 'existing') return this.presentListed(result.row);
    if (result.kind === 'rolled_back_replay') {
      await this.releaseFailedOpenMargin(input.userId, positionId, m.quote_asset, margin);
      throw new FuturesError('this open was rolled back; submit it again with a new clientOpenId', OPEN_ROLLED_BACK, 409);
    }
    if (result.kind === 'rolled_back') {
      await this.releaseFailedOpenMargin(input.userId, positionId, m.quote_asset, margin);
      throw result.err;
    }
    await this.publishPositionUpdated(result.row);
    return this.presentListed(result.row);
  }

  private async releaseFailedOpenMargin(userId: string, positionId: string, assetId: string, amount: Amount): Promise<void> {
    await this.ledger.postRecipe(
      futuresReleaseCall({
        releaseId: 1,
        positionId,
        userId,
        assetId,
        amount,
      }),
    );
  }

  async recoverAdmittedPosition(userId: string, positionId: string): Promise<Position | null> {
    if (!this.deps.accountAdmission) throw new TradingControlError('authority.unavailable');
    const original = await this.deps.accountAdmission.resolve(userId, `position:${positionId}`);
    if (!original) return null;
    const evidence = original.payload as Record<string, unknown>;
    const wire = evidence.request as Record<string, unknown>;
    if (wire.userId !== userId || evidence.positionId !== positionId) throw new TradingControlError('operation.conflict');
    const input = {
      ...wire,
      size: parseAmount(String(wire.size)),
      leverage: parseAmount(String(wire.leverage)),
    } as unknown as OpenPositionInput;
    return this.executeAdmittedPosition(input, evidence);
  }

  async setLeverage(input: SetLeverageInput, principal?: Principal): Promise<Position> {
    const leverageCheck = checkLeverage(input.leverage, this.requireLeverageCap());
    if (!leverageCheck.ok) {
      throw new FuturesError(leverageCheck.reason ?? 'leverage refused', leverageCheck.code ?? 'trade.leverage_invalid', 400);
    }

    const symbol = input.symbol.trim();
    if (!symbol) {
      throw new FuturesError('symbol is required', 'trade.bad_request', 400);
    }

    const request = `leverage:${formatAmount(input.leverage)}`;
    const adjustmentId = input.clientAdjustmentId?.trim() || request;
    const claimed = { ...input, symbol };
    const claim = await this.claimMarginAdjustment(claimed, { id: adjustmentId, request }, (row) => {
      if (row.leverage == null || parseAmount(row.leverage) === input.leverage) return null;
      const target = initialMargin({
        size: parseAmount(row.size),
        entryPrice: parseAmount(row.entry_price),
        leverage: input.leverage,
      });
      const currentMargin = parseAmount(row.margin_current ?? row.margin_initial);
      return target - currentMargin;
    });
    if (claim.kind === 'completed') return claim.result;
    let hadPriorAttempt = claim.isRetry || claim.postAttemptedAt !== null;
    let observedAttemptAt: Date | null = claim.postAttemptedAt;
    let bookedFound = false;
    let ledgerLookupFailed = false;
    let absentPastBound = false;
    let ledgerAttempted = false;
    let stampedAttemptAt: Date | null = null;
    let preparedPriorAttempt = hadPriorAttempt;
    try {
      const prepared = await this.sql.begin(async (tx) => {
        const row = await this.lockOpenIsolatedPositionForAdjustment(tx, {
          userId: input.userId,
          symbol,
          positionId: input.positionId,
          crossModeMessage: 'live re-leverage is isolated-only — margin mode is set at open',
        });
        const record = await this.loadMarginAdjustmentForUpdate(tx, { positionId: row.id, adjustmentId, request });
        if (record.status === 'completed' && record.result) return { kind: 'replay' as const, result: record.result };
        const prevSeq = Number(row.margin_adjust_seq);
        const seq = record.sequence ?? (Number.isFinite(prevSeq) && prevSeq >= 1 ? prevSeq : 1) + 1;
        observedAttemptAt = record.post_attempted_at ?? null;
        hadPriorAttempt = hadPriorAttempt || record.post_attempted_at != null;

        if (hadPriorAttempt) {
          const lookupStartedAt = this.now();
          let booked: BookedMarginMovement | null;
          try {
            booked = await this.lookupBookedMarginAdjustment(row, seq, 'leverage');
          } catch (err) {
            ledgerLookupFailed = true;
            throw err;
          }
          if (booked) {
            bookedFound = true;
            const updated = await this.finalizeBookedMarginAdjustment(tx, {
              row,
              adjustmentId,
              sequence: seq,
              parsed: { kind: 'leverage', leverage: input.leverage },
              booked,
            });
            return { kind: 'finalized' as const, row: updated };
          }
          const lastAttempt = record.post_attempted_at ?? record.created_at ?? claim.createdAt;
          absentPastBound = lookupStartedAt.getTime() - lastAttempt.getTime() >= POST_IN_FLIGHT_BOUND_SECONDS * 1000;
          if (record.planned_delta == null && !absentPastBound) {
            throw new FuturesError(
              'a previous leverage change is still in flight — retry once its window elapses',
              MARGIN_ADJUSTMENT_IN_PROGRESS,
              409,
            );
          }
        }

        await this.assertLiquidationHold(tx, row.id, 'set_leverage');

        if (row.leverage == null) {
          throw new FuturesError('leverage was not recorded on this position', 'leverage_not_recorded', 400);
        }
        const currentLeverage = parseAmount(row.leverage);
        if (currentLeverage === input.leverage) {
          await tx`UPDATE trade.positions
            SET margin_adjust_seq = GREATEST(margin_adjust_seq, ${seq}),
                margin_adjust_request = NULL, updated_at = now()
            WHERE id = ${row.id} AND margin_adjust_request = ${adjustmentId}`;
          const result = presentPosition(row);
          await tx`UPDATE trade.position_margin_adjustments
            SET status = 'completed', result = ${tx.json(result)}, completed_at = now()
            WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId} AND status = 'pending'`;
          return { kind: 'finalized' as const, row };
        }

        const size = parseAmount(row.size);
        const entryPrice = parseAmount(row.entry_price);
        const currentMargin = parseAmount(row.margin_current ?? row.margin_initial);
        const target = initialMargin({ size, entryPrice, leverage: input.leverage });
        const delta = record.planned_delta != null ? parseAmount(record.planned_delta) : target - currentMargin;
        const nextMargin = currentMargin + delta;

        if (delta < 0n) {
          const at = this.now();
          const mark = await this.markFor(row.market_id, row.symbol, at, size);
          if (nextMargin <= 0n || (await this.wouldBeLiquidatable(row, nextMargin, mark.price, `re-leverage-gate:${row.id}`))) {
            throw new FuturesError(
              `refusing leverage ${formatAmount(input.leverage)}x — new isolated margin would already be in liquidation at the current mark`,
              LEVERAGE_WOULD_LIQUIDATE,
              400,
            );
          }
        }

        if (input.leverage > currentLeverage) {
          if (!principal || principal.userId !== input.userId) throw new TradingControlError('auth.credential_denied');
          if (!this.deps.accountAdmission) throw new TradingControlError('authority.unavailable');
          await this.deps.accountAdmission.admit(
            principal,
            'order.increase',
            `position.leverage:${row.id}:${adjustmentId}`,
            businessPayload({
              positionId: row.id,
              adjustmentId,
              size,
              entryPrice,
              currentMargin,
              target,
              leverage: input.leverage,
              assetId: row.margin_asset,
            }),
          );
        }

        if (delta > 0n) {
          this.refuseIfFuturesExposureOff();
          const figures = await this.collateralForCredit(input.userId, row.margin_asset, tx);
          if (figures.free < delta) {
            throw new FuturesError(
              `need ${formatAmount(delta)} ${row.margin_asset} extra isolated margin, have ${formatAmount(figures.free)}`,
              LEVERAGE_INSUFFICIENT_MARGIN,
              400,
            );
          }
          this.assertHaircutCredit(figures, delta);
        }

        if (delta === 0n) {
          const [updated] = PositionRow.array().parse(
            await tx`
            UPDATE trade.positions p
            SET leverage = ${formatAmount(input.leverage)},
                margin_initial = ${formatAmount(target)},
                margin_current = ${formatAmount(nextMargin)},
                margin_adjust_seq = ${seq},
                margin_adjust_request = NULL,
                updated_at = now()
            FROM trade.markets m
            WHERE p.id = ${row.id}
              AND p.user_id = ${input.userId}
              AND p.status = 'open'
              AND m.id = p.market_id
            RETURNING p.*, m.symbol, m.contract_size
          `,
          );
          if (!updated) {
            throw new FuturesError('position changed underneath this leverage update', 'trade.position_not_open', 409);
          }
          const result = presentPosition(updated);
          await tx`UPDATE trade.position_margin_adjustments
            SET status = 'completed', result = ${tx.json(result)}, completed_at = now()
            WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId} AND status = 'pending'`;
          return { kind: 'finalized' as const, row: updated };
        }

        const attemptAt = await this.stampAttemptInTx(tx, {
          positionId: row.id,
          adjustmentId,
          attemptAt: this.now(),
          plannedDelta: delta,
        });
        return { kind: 'post' as const, seq, delta, target, attemptAt, hadPriorAttempt };
      });

      if (prepared.kind === 'replay') return prepared.result;
      if (prepared.kind === 'finalized') {
        await this.publishPositionUpdated(prepared.row);
        return presentPosition(prepared.row);
      }
      stampedAttemptAt = prepared.attemptAt;
      preparedPriorAttempt = prepared.hadPriorAttempt;
      await this.beforeMarginPostTx?.(request);

      const row = await this.sql.begin(async (tx) => {
        const row = await this.lockOpenIsolatedPositionForAdjustment(tx, {
          userId: input.userId,
          symbol,
          positionId: input.positionId,
          crossModeMessage: 'live re-leverage is isolated-only — margin mode is set at open',
        });
        const record = await this.loadMarginAdjustmentForUpdate(tx, { positionId: row.id, adjustmentId, request });
        if (record.status === 'completed' && record.result) return record.result;
        await this.assertLiquidationHold(tx, row.id, 'set_leverage');

        const liveMargin = parseAmount(row.margin_current ?? row.margin_initial);
        const nextMargin =
          prepared.delta >= 0n ? liveMargin + prepared.delta : liveMargin > -prepared.delta ? liveMargin + prepared.delta : 0n;

        if (prepared.delta > 0n) {
          this.refuseIfFuturesExposureOff();
          await this.lockCollateral(tx, input.userId, row.margin_asset);
          const figures = await this.collateralForCredit(input.userId, row.margin_asset, tx);
          if (figures.free < prepared.delta) {
            throw new FuturesError(
              `need ${formatAmount(prepared.delta)} ${row.margin_asset} extra isolated margin, have ${formatAmount(figures.free)}`,
              LEVERAGE_INSUFFICIENT_MARGIN,
              400,
            );
          }
          this.assertHaircutCredit(figures, prepared.delta);
          ledgerAttempted = true;
          await this.ledger.postRecipe(
            futuresAddCall({
              positionId: row.id,
              userId: input.userId,
              assetId: row.margin_asset,
              amount: prepared.delta,
              sequence: prepared.seq,
            }),
          );
        } else {
          const at = this.now();
          const mark = await this.markFor(row.market_id, row.symbol, at, parseAmount(row.size));
          if (nextMargin <= 0n || (await this.wouldBeLiquidatable(row, nextMargin, mark.price, `re-leverage-gate:${row.id}`))) {
            throw new FuturesError(
              `refusing leverage ${formatAmount(input.leverage)}x — new isolated margin would already be in liquidation at the current mark`,
              LEVERAGE_WOULD_LIQUIDATE,
              400,
            );
          }
          ledgerAttempted = true;
          await this.ledger.postRecipe(
            futuresReleaseCall({
              releaseId: prepared.seq,
              positionId: row.id,
              userId: input.userId,
              assetId: row.margin_asset,
              amount: -prepared.delta,
            }),
          );
        }
        await this.afterMarginLedgerPost?.(request);

        const [updated] = PositionRow.array().parse(
          await tx`
          UPDATE trade.positions p
          SET leverage = ${formatAmount(input.leverage)},
              margin_initial = ${formatAmount(prepared.target)},
              margin_current = ${formatAmount(nextMargin)},
              margin_adjust_seq = ${prepared.seq},
              margin_adjust_request = NULL,
              updated_at = now()
          FROM trade.markets m
          WHERE p.id = ${row.id}
            AND p.user_id = ${input.userId}
            AND p.status = 'open'
            AND m.id = p.market_id
          RETURNING p.*, m.symbol, m.contract_size
        `,
        );
        if (!updated) {
          throw new FuturesError('position changed underneath this leverage update', 'trade.position_not_open', 409);
        }
        const result = presentPosition(updated);
        await tx`UPDATE trade.position_margin_adjustments
          SET status = 'completed', result = ${tx.json(result)}, completed_at = now()
          WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId} AND status = 'pending'`;
        return updated;
      });

      if (!('user_id' in row)) return row;
      await this.publishPositionUpdated(row);
      return presentPosition(row);
    } catch (err) {
      if (!isLockTimeout(err) && !bookedFound) {
        if (stampedAttemptAt !== null) {
          if ((!preparedPriorAttempt || (absentPastBound && !ledgerLookupFailed)) && (!ledgerAttempted || provesPostNotCommitted(err))) {
            await this.abandonMarginAdjustment(claimed, { adjustmentId, expectedAttemptAt: stampedAttemptAt });
          }
        } else if (!hadPriorAttempt || (absentPastBound && !ledgerLookupFailed)) {
          await this.abandonMarginAdjustment(claimed, { adjustmentId, expectedAttemptAt: observedAttemptAt });
        }
      }
      if (isLockTimeout(err)) {
        throw new FuturesError(
          'another mutation of this position is already in flight — retry in a moment',
          'trade.close_in_progress',
          409,
        );
      }
      throw err;
    }
  }

  async addIsolatedMargin(input: AddIsolatedMarginInput): Promise<Position> {
    const collateralCheck = checkCollateralClassForMargin(input.collateralClass);
    if (!collateralCheck.ok) {
      throw new FuturesError(collateralCheck.reason, collateralCheck.code, 400);
    }
    if (input.amount <= 0n) {
      throw new FuturesError('isolated margin add must be a positive decimal amount', 'trade.bad_request', 400);
    }

    const symbol = input.symbol.trim();
    if (!symbol) {
      throw new FuturesError('symbol is required', 'trade.bad_request', 400);
    }

    const request = `add:${formatAmount(input.amount)}`;
    const adjustmentId = input.clientAdjustmentId?.trim() || request;
    const claimed = { ...input, symbol };
    const claim = await this.claimMarginAdjustment(claimed, { id: adjustmentId, request }, () => input.amount);
    if (claim.kind === 'completed') return claim.result;
    let hadPriorAttempt = claim.isRetry || claim.postAttemptedAt !== null;
    let observedAttemptAt: Date | null = claim.postAttemptedAt;
    let bookedFound = false;
    let ledgerLookupFailed = false;
    let absentPastBound = false;
    let ledgerAttempted = false;
    let stampedAttemptAt: Date | null = null;
    let preparedPriorAttempt = hadPriorAttempt;
    try {
      const prepared = await this.sql.begin(async (tx) => {
        const row = await this.lockOpenIsolatedPositionForAdjustment(tx, {
          userId: input.userId,
          symbol,
          positionId: input.positionId,
          crossModeMessage: 'live margin add is isolated-only — margin mode is set at open',
        });
        const record = await this.loadMarginAdjustmentForUpdate(tx, { positionId: row.id, adjustmentId, request });
        if (record.status === 'completed' && record.result) return { kind: 'replay' as const, result: record.result };
        const prevSeq = Number(row.margin_adjust_seq);
        const seq = record.sequence ?? (Number.isFinite(prevSeq) && prevSeq >= 1 ? prevSeq : 1) + 1;
        observedAttemptAt = record.post_attempted_at ?? null;
        hadPriorAttempt = hadPriorAttempt || record.post_attempted_at != null;

        if (hadPriorAttempt) {
          const lookupStartedAt = this.now();
          let booked: BookedMarginMovement | null;
          try {
            booked = await this.lookupBookedMarginAdjustment(row, seq, 'add');
          } catch (err) {
            ledgerLookupFailed = true;
            throw err;
          }
          if (booked) {
            bookedFound = true;
            const updated = await this.finalizeBookedMarginAdjustment(tx, {
              row,
              adjustmentId,
              sequence: seq,
              parsed: { kind: 'add', amount: input.amount },
              booked,
            });
            return { kind: 'finalized' as const, row: updated };
          }
          const lastAttempt = record.post_attempted_at ?? record.created_at ?? claim.createdAt;
          absentPastBound = lookupStartedAt.getTime() - lastAttempt.getTime() >= POST_IN_FLIGHT_BOUND_SECONDS * 1000;
        }

        await this.assertLiquidationHold(tx, row.id, 'add_margin');

        const available = await this.ledger.balance(userAvailable(input.userId, row.margin_asset));
        if (available.amount < input.amount) {
          throw new FuturesError(
            `need ${formatAmount(input.amount)} ${row.margin_asset} extra isolated margin, have ${formatAmount(available.amount)}`,
            LEVERAGE_INSUFFICIENT_MARGIN,
            400,
          );
        }

        const attemptAt = await this.stampAttemptInTx(tx, {
          positionId: row.id,
          adjustmentId,
          attemptAt: this.now(),
          plannedDelta: input.amount,
        });
        return { kind: 'post' as const, seq, attemptAt, hadPriorAttempt };
      });

      if (prepared.kind === 'replay') return prepared.result;
      if (prepared.kind === 'finalized') {
        await this.publishPositionUpdated(prepared.row);
        return presentPosition(prepared.row);
      }
      stampedAttemptAt = prepared.attemptAt;
      preparedPriorAttempt = prepared.hadPriorAttempt;
      await this.beforeMarginPostTx?.(request);

      const row = await this.sql.begin(async (tx) => {
        const row = await this.lockOpenIsolatedPositionForAdjustment(tx, {
          userId: input.userId,
          symbol,
          positionId: input.positionId,
          crossModeMessage: 'live margin add is isolated-only — margin mode is set at open',
        });
        const record = await this.loadMarginAdjustmentForUpdate(tx, { positionId: row.id, adjustmentId, request });
        if (record.status === 'completed' && record.result) return record.result;
        await this.assertLiquidationHold(tx, row.id, 'add_margin');

        const available = await this.ledger.balance(userAvailable(input.userId, row.margin_asset));
        if (available.amount < input.amount) {
          throw new FuturesError(
            `need ${formatAmount(input.amount)} ${row.margin_asset} extra isolated margin, have ${formatAmount(available.amount)}`,
            LEVERAGE_INSUFFICIENT_MARGIN,
            400,
          );
        }

        ledgerAttempted = true;
        await this.ledger.postRecipe(
          futuresAddCall({
            positionId: row.id,
            userId: input.userId,
            assetId: row.margin_asset,
            amount: input.amount,
            sequence: prepared.seq,
          }),
        );
        await this.afterMarginLedgerPost?.(request);

        const nextMargin = parseAmount(row.margin_current ?? row.margin_initial) + input.amount;
        const [updated] = PositionRow.array().parse(
          await tx`
          UPDATE trade.positions p
          SET margin_current = ${formatAmount(nextMargin)},
              margin_adjust_seq = ${prepared.seq},
              margin_adjust_request = NULL,
              updated_at = now()
          FROM trade.markets m
          WHERE p.id = ${row.id}
            AND p.user_id = ${input.userId}
            AND p.status = 'open'
            AND m.id = p.market_id
          RETURNING p.*, m.symbol, m.contract_size
        `,
        );
        if (!updated) {
          throw new FuturesError('position changed underneath this margin add', 'trade.position_not_open', 409);
        }
        const result = presentPosition(updated);
        await tx`UPDATE trade.position_margin_adjustments
          SET status = 'completed', result = ${tx.json(result)}, completed_at = now()
          WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId} AND status = 'pending'`;
        return updated;
      });

      if (!('user_id' in row)) return row;
      await this.publishPositionUpdated(row);
      return presentPosition(row);
    } catch (err) {
      if (!isLockTimeout(err) && !bookedFound) {
        if (stampedAttemptAt !== null) {
          if ((!preparedPriorAttempt || (absentPastBound && !ledgerLookupFailed)) && (!ledgerAttempted || provesPostNotCommitted(err))) {
            await this.abandonMarginAdjustment(claimed, { adjustmentId, expectedAttemptAt: stampedAttemptAt });
          }
        } else if (!hadPriorAttempt || (absentPastBound && !ledgerLookupFailed)) {
          await this.abandonMarginAdjustment(claimed, { adjustmentId, expectedAttemptAt: observedAttemptAt });
        }
      }
      if (isLockTimeout(err)) {
        throw new FuturesError(
          'another mutation of this position is already in flight — retry in a moment',
          'trade.close_in_progress',
          409,
        );
      }
      throw err;
    }
  }

  async reduceIsolatedMargin(input: ReduceIsolatedMarginInput): Promise<Position> {
    if (input.amount <= 0n) {
      throw new FuturesError('isolated margin reduce must be a positive decimal amount', 'trade.bad_request', 400);
    }

    const symbol = input.symbol.trim();
    if (!symbol) {
      throw new FuturesError('symbol is required', 'trade.bad_request', 400);
    }

    const request = `release:${formatAmount(input.amount)}`;
    const adjustmentId = input.clientAdjustmentId?.trim() || request;
    const claimed = { ...input, symbol };
    const claim = await this.claimMarginAdjustment(claimed, { id: adjustmentId, request }, () => -input.amount);
    if (claim.kind === 'completed') return claim.result;
    let hadPriorAttempt = claim.isRetry || claim.postAttemptedAt !== null;
    let observedAttemptAt: Date | null = claim.postAttemptedAt;
    let bookedFound = false;
    let ledgerLookupFailed = false;
    let absentPastBound = false;
    let ledgerAttempted = false;
    let stampedAttemptAt: Date | null = null;
    let preparedPriorAttempt = hadPriorAttempt;
    try {
      const prepared = await this.sql.begin(async (tx) => {
        const row = await this.lockOpenIsolatedPositionForAdjustment(tx, {
          userId: input.userId,
          symbol,
          positionId: input.positionId,
          crossModeMessage: 'live margin reduce is isolated-only — margin mode is set at open',
        });
        const record = await this.loadMarginAdjustmentForUpdate(tx, { positionId: row.id, adjustmentId, request });
        if (record.status === 'completed' && record.result) return { kind: 'replay' as const, result: record.result };
        const prevSeq = Number(row.margin_adjust_seq);
        const seq = record.sequence ?? (Number.isFinite(prevSeq) && prevSeq >= 1 ? prevSeq : 1) + 1;
        observedAttemptAt = record.post_attempted_at ?? null;
        hadPriorAttempt = hadPriorAttempt || record.post_attempted_at != null;

        if (hadPriorAttempt) {
          const lookupStartedAt = this.now();
          let booked: BookedMarginMovement | null;
          try {
            booked = await this.lookupBookedMarginAdjustment(row, seq, 'release');
          } catch (err) {
            ledgerLookupFailed = true;
            throw err;
          }
          if (booked) {
            bookedFound = true;
            const updated = await this.finalizeBookedMarginAdjustment(tx, {
              row,
              adjustmentId,
              sequence: seq,
              parsed: { kind: 'release', amount: input.amount },
              booked,
            });
            return { kind: 'finalized' as const, row: updated };
          }
          const lastAttempt = record.post_attempted_at ?? record.created_at ?? claim.createdAt;
          absentPastBound = lookupStartedAt.getTime() - lastAttempt.getTime() >= POST_IN_FLIGHT_BOUND_SECONDS * 1000;
        }

        await this.assertLiquidationHold(tx, row.id, 'reduce_margin');

        const currentMargin = parseAmount(row.margin_current ?? row.margin_initial);
        const initial = parseAmount(row.margin_initial);
        const nextMargin = currentMargin - input.amount;
        if (nextMargin < initial) {
          throw new FuturesError(
            `refusing to pull isolated margin below initial ${formatAmount(initial)} ${row.margin_asset}`,
            MARGIN_BELOW_INITIAL,
            400,
          );
        }

        const at = this.now();
        const mark = await this.markFor(row.market_id, row.symbol, at, parseAmount(row.size));
        if (await this.wouldBeLiquidatable(row, nextMargin, mark.price, `margin-reduce-gate:${row.id}`)) {
          throw new FuturesError(
            `refusing isolated margin reduce — remaining collateral would already be in liquidation at the current mark`,
            MARGIN_WOULD_LIQUIDATE,
            400,
          );
        }

        const attemptAt = await this.stampAttemptInTx(tx, {
          positionId: row.id,
          adjustmentId,
          attemptAt: this.now(),
          plannedDelta: -input.amount,
        });
        return { kind: 'post' as const, seq, attemptAt, hadPriorAttempt };
      });

      if (prepared.kind === 'replay') return prepared.result;
      if (prepared.kind === 'finalized') {
        await this.publishPositionUpdated(prepared.row);
        return presentPosition(prepared.row);
      }
      stampedAttemptAt = prepared.attemptAt;
      preparedPriorAttempt = prepared.hadPriorAttempt;
      await this.beforeMarginPostTx?.(request);

      const row = await this.sql.begin(async (tx) => {
        const row = await this.lockOpenIsolatedPositionForAdjustment(tx, {
          userId: input.userId,
          symbol,
          positionId: input.positionId,
          crossModeMessage: 'live margin reduce is isolated-only — margin mode is set at open',
        });
        const record = await this.loadMarginAdjustmentForUpdate(tx, { positionId: row.id, adjustmentId, request });
        if (record.status === 'completed' && record.result) return record.result;
        await this.assertLiquidationHold(tx, row.id, 'reduce_margin');

        const liveMargin = parseAmount(row.margin_current ?? row.margin_initial);
        const initial = parseAmount(row.margin_initial);
        const nextMargin = liveMargin - input.amount;
        if (nextMargin < initial) {
          throw new FuturesError(
            `refusing to pull isolated margin below initial ${formatAmount(initial)} ${row.margin_asset}`,
            MARGIN_BELOW_INITIAL,
            400,
          );
        }

        const at = this.now();
        const mark = await this.markFor(row.market_id, row.symbol, at, parseAmount(row.size));
        if (await this.wouldBeLiquidatable(row, nextMargin, mark.price, `margin-reduce-gate:${row.id}`)) {
          throw new FuturesError(
            `refusing isolated margin reduce — remaining collateral would already be in liquidation at the current mark`,
            MARGIN_WOULD_LIQUIDATE,
            400,
          );
        }

        ledgerAttempted = true;
        await this.ledger.postRecipe(
          futuresReleaseCall({
            releaseId: prepared.seq,
            positionId: row.id,
            userId: input.userId,
            assetId: row.margin_asset,
            amount: input.amount,
          }),
        );
        await this.afterMarginLedgerPost?.(request);

        const [updated] = PositionRow.array().parse(
          await tx`
          UPDATE trade.positions p
          SET margin_current = ${formatAmount(nextMargin)},
              margin_adjust_seq = ${prepared.seq},
              margin_adjust_request = NULL,
              updated_at = now()
          FROM trade.markets m
          WHERE p.id = ${row.id}
            AND p.user_id = ${input.userId}
            AND p.status = 'open'
            AND m.id = p.market_id
          RETURNING p.*, m.symbol, m.contract_size
        `,
        );
        if (!updated) {
          throw new FuturesError('position changed underneath this margin reduce', 'trade.position_not_open', 409);
        }
        const result = presentPosition(updated);
        await tx`UPDATE trade.position_margin_adjustments
          SET status = 'completed', result = ${tx.json(result)}, completed_at = now()
          WHERE position_id = ${row.id} AND client_adjustment_id = ${adjustmentId} AND status = 'pending'`;
        return updated;
      });

      if (!('user_id' in row)) return row;
      await this.publishPositionUpdated(row);
      return presentPosition(row);
    } catch (err) {
      if (!isLockTimeout(err) && !bookedFound) {
        if (stampedAttemptAt !== null) {
          if ((!preparedPriorAttempt || (absentPastBound && !ledgerLookupFailed)) && (!ledgerAttempted || provesPostNotCommitted(err))) {
            await this.abandonMarginAdjustment(claimed, { adjustmentId, expectedAttemptAt: stampedAttemptAt });
          }
        } else if (!hadPriorAttempt || (absentPastBound && !ledgerLookupFailed)) {
          await this.abandonMarginAdjustment(claimed, { adjustmentId, expectedAttemptAt: observedAttemptAt });
        }
      }
      if (isLockTimeout(err)) {
        throw new FuturesError(
          'another mutation of this position is already in flight — retry in a moment',
          'trade.close_in_progress',
          409,
        );
      }
      throw err;
    }
  }

  async close(userId: string, positionId: string): Promise<Position> {
    const outcome = await this.closeAtomically(userId, positionId);
    if (!outcome.extras.replayed) await this.publishPositionUpdated(outcome.row, outcome.extras);
    return this.presentListed(outcome.row, outcome.extras);
  }

  private async closeAtomically(userId: string, positionId: string): Promise<{ row: PositionRow; extras: PresentExtras }> {
    try {
      return await this.sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL lock_timeout = ${CLOSE_LOCK_TIMEOUT_MS}`);

        const [row] = PositionRow.array().parse(
          await tx`
          SELECT p.*, m.symbol, m.contract_size
          FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id
          WHERE p.id = ${positionId} AND p.user_id = ${userId}
          LIMIT 1
          FOR UPDATE OF p
        `,
        );
        if (!row) throw new FuturesError('position not found', 'trade.position_not_found', 404);
        if (row.status === 'closed') {
          const storedMark =
            row.accepted_mark == null || row.accepted_mark.trim() === '' ? null : formatAmount(parseAmount(row.accepted_mark));
          return {
            row,
            extras: {
              replayed: true,
              markPrice: storedMark,
              markReason: storedMark == null ? 'mark_missing' : null,
            },
          };
        }
        if (row.status !== 'open' && row.status !== 'closing') {
          throw new FuturesError(`position is ${row.status}`, 'trade.position_not_open', 400);
        }
        if (row.status === 'open' && this.matched.matchingEnabled) this.refuseCloseAtMark();
        await this.assertLiquidationHold(tx, row.id, 'close');
        this.assertNoPendingMarginAdjustment(row);

        const at = this.now();
        const authorisesSize = parseAmount(row.size);
        const markOrDark = await this.tryMarkForMarking(row.market_id, row.symbol, at, authorisesSize);

        if (!markOrDark.ok) {
          if (row.status === 'closing') {
            return { row, extras: { markPrice: null, realizedPnl: null } };
          }
          const [frozen] = PositionRow.array().parse(
            await tx`
            UPDATE trade.positions p
            SET status = 'closing',
                closing_reason = ${markOrDark.reason},
                updated_at = now()
            FROM trade.markets m
            WHERE p.id = ${positionId}
              AND p.user_id = ${userId}
              AND p.status = 'open'
              AND m.id = p.market_id
            RETURNING p.*, m.symbol, m.contract_size
          `,
          );
          if (!frozen) {
            throw new FuturesError('position changed underneath this close', 'trade.position_not_open', 409);
          }
          return { row: frozen, extras: { markPrice: null, realizedPnl: null } };
        }

        const mark = markOrDark.mark;

        const previous = readAcceptedMark(row);

        const settlingFromClosing = row.status === 'closing';
        let exitPrice: string;
        if (settlingFromClosing) {
          if (row.accepted_mark == null || row.accepted_mark.trim() === '') {
            throw new FuturesError(
              'closing position has no accepted_mark to settle at — refuse invent from current mark',
              'trade.closing_basis_missing',
              503,
            );
          }
          exitPrice = formatAmount(parseAmount(row.accepted_mark));
        } else {
          exitPrice = formatAmount(mark.price);
        }

        const plan = planClose({
          closeId: closeIdFor(row.id),
          position: {
            positionId: row.id,
            userId,
            side: row.side,
            size: parseAmount(row.size),
            entryPrice: parseAmount(row.entry_price),
            margin: parseAmount(row.margin_current ?? row.margin_initial),
            marginAsset: row.margin_asset,
          },
          exitPrice,
        });
        if (!plan.close) {
          throw new FuturesError(`cannot close: ${plan.reason}`, 'trade.close_refused', 400);
        }

        if (plan.profit > 0n) {
          if (!settlingFromClosing) {
            this.requirePayoutGrade(mark, previous, at);
          }

          if (this.deps.profitSource == null) {
            throw new FuturesError(
              `Cannot realise ${formatAmount(plan.profit)} ${row.margin_asset} of profit — ${PROFIT_SOURCE_UNCONFIGURED}`,
              'trade.profit_source_unconfigured',
              403,
            );
          }
        }

        if (plan.fromInsurance > 0n) {
          const insurance = await checkInsuranceBound({
            assetId: row.margin_asset,
            fromInsurance: plan.fromInsurance,
            balance: (ref) => this.ledger.balance(ref),
          });
          if (!insurance.ok) {
            throw new FuturesError(`Cannot close through insurance shortfall — ${insurance.reason}`, INSURANCE_UNDERFUNDED, 409);
          }
        }

        await this.postClosePlan(tx, { userId, positionId: row.id, assetId: row.margin_asset, plan });

        const [closed] = PositionRow.array().parse(
          await tx`
          UPDATE trade.positions p
          SET status = 'closed',
              closed_at = now(),
              updated_at = now(),
              closing_reason = NULL,
              accepted_mark = ${exitPrice},
              accepted_mark_at = ${at}
          FROM trade.markets m
          WHERE p.id = ${positionId}
            AND p.user_id = ${userId}
            AND p.status IN ('open', 'closing')
            AND m.id = p.market_id
          RETURNING p.*, m.symbol, m.contract_size
        `,
        );
        if (!closed) {
          throw new FuturesError('position changed underneath this close', 'trade.position_not_open', 409);
        }

        return {
          row: closed,
          extras: {
            markPrice: formatAmount(plan.exitPrice),
            realizedPnl: formatAmount(plan.realizedPnl),
          },
        };
      });
    } catch (err) {
      if (isLockTimeout(err)) {
        throw new FuturesError('another close of this position is already in flight — retry in a moment', 'trade.close_in_progress', 409);
      }
      throw err;
    }
  }

  private refuseCloseAtMark(): never {
    throw new FuturesError(
      'closing at the mark is retired while futures orders go through the matching engine — place a reduce-only order',
      'trade.futures_close_at_mark_retired',
      409,
    );
  }

  private async postClosePlan(
    tx: TransactionSql,
    input: {
      userId: string;
      positionId: string;
      assetId: string;
      plan: { readonly calls: readonly PostRecipeCall[]; readonly profitId: string | null; readonly profit: Amount };
    },
  ): Promise<void> {
    const { plan } = input;
    if (plan.profitId !== null) {
      await payOrOweProfit({
        tx,
        ledger: this.ledger,
        profitId: plan.profitId,
        positionId: input.positionId,
        userId: input.userId,
        assetId: input.assetId,
        amount: plan.profit,
      });
    }
    for (const call of plan.calls) {
      if (call.recipe !== 'futuresRealizeProfit') await this.ledger.postRecipe(call);
    }
  }

  private async publishPositionUpdated(
    row: PositionRow,
    extras?: { markPrice?: string | null; realizedPnl?: string | null },
  ): Promise<void> {
    if (!this.bus) return;
    const size = parseAmount(row.size);
    const entry = parseAmount(row.entry_price);
    const SCALE = 10n ** 18n;
    const notional = (size * entry) / SCALE;
    const ts = new Date().toISOString();
    await this.bus.publish(
      'positionUpdated',
      {
        positionId: row.id,
        userId: row.user_id,
        marketId: row.market_id,
        symbol: row.symbol,
        status: row.status,
        side: row.side,
        contracts: formatAmount(size),
        entryPrice: formatAmount(entry),
        markPrice: extras?.markPrice ?? null,
        notional: formatAmount(notional),
        leverage: row.leverage == null ? null : formatAmount(parseAmount(row.leverage)),
        collateral: formatAmount(parseAmount(row.margin_current ?? row.margin_initial)),
        unrealizedPnl: null,
        realizedPnl: extras?.realizedPnl ?? null,
        liquidationPrice: row.liq_price != null ? formatAmount(parseAmount(row.liq_price)) : null,
        marginMode: row.margin_mode,
        fundingPaid: formatAmount(parseAmount(row.funding_paid ?? '0')),
        closingReason: row.status === 'closing' ? (row.closing_reason ?? null) : null,
        ts,
      },
      { idempotencyKey: `trade.position.updated:${row.id}:${row.status}:${ts}` },
    );
  }

  private async reduceOnlyOpen(input: OpenPositionInput): Promise<Position> {
    const clientOpenId = input.clientOpenId?.trim() ?? '';
    if (clientOpenId.length === 0 || clientOpenId.length > 64) {
      throw new FuturesError(
        'clientOpenId is required (1–64 chars) — omit would double-lock margin on retry',
        'trade.client_open_id_required',
        400,
      );
    }
    const market = MarketLotRow.array().parse(
      await this.sql`
      SELECT id, symbol, kind, lot_size FROM trade.markets WHERE symbol = ${input.symbol} LIMIT 1
    `,
    );
    const m = market[0];
    if (!m) throw new FuturesError(`unknown market ${input.symbol}`, 'trade.market_not_found', 404);
    if (m.kind !== 'futures') {
      throw new FuturesError(`market ${input.symbol} is ${m.kind}, not futures`, 'trade.not_futures_market', 400);
    }

    const stored = ReduceOnlyRequestRow.array().parse(
      await this.sql`
      SELECT reduce_only, outcome FROM trade.futures_open_requests
      WHERE user_id = ${input.userId} AND market_id = ${m.id} AND client_open_id = ${clientOpenId}
    `,
    );
    if (stored[0]?.outcome) return replayReduceOnly(stored[0].outcome);
    if (!stored[0]) {
      await this.sql`
        INSERT INTO trade.futures_open_requests (user_id, market_id, client_open_id, reduce_only)
        VALUES (${input.userId}, ${m.id}, ${clientOpenId}, true)
        ON CONFLICT (user_id, market_id, client_open_id) DO NOTHING
      `;
      const again = ReduceOnlyOutcomeRow.array().parse(
        await this.sql`
        SELECT outcome FROM trade.futures_open_requests
        WHERE user_id = ${input.userId} AND market_id = ${m.id} AND client_open_id = ${clientOpenId}
      `,
      );
      if (again[0]?.outcome) return replayReduceOnly(again[0].outcome);
    }

    const refuse = async (code: string, message: string): Promise<never> => {
      const outcome: ReduceOnlyOutcome = { refused: true, code, message };
      await this.sql`
        UPDATE trade.futures_open_requests
        SET outcome = ${this.sql.json(outcome as never)}
        WHERE user_id = ${input.userId} AND market_id = ${m.id} AND client_open_id = ${clientOpenId}
          AND outcome IS NULL
      `;
      throw new FuturesError(message, code, 400);
    };

    if (input.size <= 0n) return refuse('trade.size_invalid', `size must be greater than zero, got ${formatAmount(input.size)}`);

    const opposite = input.side === 'long' ? 'short' : 'long';
    const rows = PositionLotRow.array().parse(
      await this.sql`
      SELECT p.*, m.symbol, m.contract_size, m.lot_size
      FROM trade.positions p
      JOIN trade.markets m ON m.id = p.market_id
      WHERE p.user_id = ${input.userId} AND p.market_id = ${m.id} AND p.status = 'open' AND p.side = ${opposite}
      LIMIT 1
    `,
    );
    const target = rows[0];
    if (!target) {
      return refuse('trade.reduce_only_would_increase', 'reduce-only would open or enlarge a position');
    }
    const size = parseAmount(target.size);
    const quantity = input.size > size ? size : input.size;
    const lot = checkCloseQuantity({ quantity, size, lotSize: parseAmount(target.lot_size) });
    if (!lot.ok) return refuse(lot.code, lot.reason);

    const position = await this.closeQuantity(input.userId, target.id, { quantity, clientCloseId: clientOpenId });
    const outcome: ReduceOnlyOutcome = { refused: false, position };
    await this.sql`
      UPDATE trade.futures_open_requests
      SET outcome = ${this.sql.json(outcome as never)}
      WHERE user_id = ${input.userId} AND market_id = ${m.id} AND client_open_id = ${clientOpenId}
    `;
    return position;
  }

  async closeQuantity(userId: string, positionId: string, input: { quantity: Amount; clientCloseId: string }): Promise<Position> {
    const clientCloseId = input.clientCloseId.trim();
    if (clientCloseId.length === 0 || clientCloseId.length > 160) {
      throw new FuturesError('clientCloseId is required (1–160 chars)', 'trade.client_close_id_required', 400);
    }
    const outcome = await this.closePartialAtomically(userId, positionId, { quantity: input.quantity, clientCloseId });
    if ('replay' in outcome) return outcome.replay;
    await this.publishPositionUpdated(outcome.row, outcome.extras);
    return presentPosition(outcome.row, outcome.extras);
  }

  private async closePartialAtomically(
    userId: string,
    positionId: string,
    partial: { quantity: Amount; clientCloseId: string },
  ): Promise<{ replay: Position } | { row: PositionRow; extras: { markPrice: string | null; realizedPnl: string | null } }> {
    try {
      return await this.sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL lock_timeout = ${CLOSE_LOCK_TIMEOUT_MS}`);
        await tx`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext(${partial.clientCloseId}))`;
        const prior = CloseIntentRow.array().parse(
          await tx`
          SELECT result FROM trade.position_close_intents
          WHERE user_id = ${userId} AND client_close_id = ${partial.clientCloseId}
        `,
        );
        if (prior[0]) return { replay: prior[0].result };

        const [row] = PositionMaybeLotRow.array().parse(
          await tx`
          SELECT p.*, m.symbol, m.contract_size, m.lot_size
          FROM trade.positions p
          JOIN trade.markets m ON m.id = p.market_id
          WHERE p.id = ${positionId} AND p.user_id = ${userId}
          LIMIT 1
          FOR UPDATE OF p
        `,
        );
        if (!row) throw new FuturesError('position not found', 'trade.position_not_found', 404);
        const again = CloseIntentRow.array().parse(
          await tx`
          SELECT result FROM trade.position_close_intents
          WHERE user_id = ${userId} AND client_close_id = ${partial.clientCloseId}
        `,
        );
        if (again[0]) return { replay: again[0].result };
        if (row.status !== 'open' && row.status !== 'closing') {
          throw new FuturesError(`position is ${row.status}`, 'trade.position_not_open', 400);
        }
        if (row.status === 'open' && this.matched.matchingEnabled) this.refuseCloseAtMark();
        await this.assertLiquidationHold(tx, row.id, 'close');
        this.assertNoPendingMarginAdjustment(row);

        const size = parseAmount(row.size);
        const lotCheck = checkCloseQuantity({
          quantity: partial.quantity,
          size,
          lotSize: row.lot_size == null ? null : parseAmount(row.lot_size),
        });
        if (!lotCheck.ok) throw new FuturesError(lotCheck.reason, lotCheck.code, 400);

        const settlingFromClosing = row.status === 'closing';
        if (settlingFromClosing && partial.quantity !== size) {
          throw new FuturesError(
            'position is waiting to exit at its frozen mark; only a full close is accepted',
            'trade.position_closing_full_only',
            400,
          );
        }

        const at = this.now();
        const markOrDark = await this.tryMarkForMarking(row.market_id, row.symbol, at, partial.quantity);
        if (!markOrDark.ok) {
          throw new FuturesError(markOrDark.detail, markOrDark.reason, 409);
        }
        const previous = readAcceptedMark(row);
        let exitPrice: string;
        if (settlingFromClosing) {
          if (row.accepted_mark == null || row.accepted_mark.trim() === '') {
            throw new FuturesError(
              'closing position has no accepted_mark to settle at — refuse invent from current mark',
              'trade.closing_basis_missing',
              503,
            );
          }
          exitPrice = formatAmount(parseAmount(row.accepted_mark));
        } else {
          exitPrice = formatAmount(markOrDark.mark.price);
        }
        const margin = parseAmount(row.margin_current ?? row.margin_initial);
        const marginInitial = parseAmount(row.margin_initial);
        const releaseSequence = partial.quantity === size ? 1 : Number(row.margin_adjust_seq) + 1;
        const closeId = partial.quantity === size ? closeIdFor(row.id) : `close:${row.id}:${partial.clientCloseId}`;
        const plan = planProportionalClose({
          closeId,
          positionId: row.id,
          userId,
          side: row.side,
          size,
          closeQty: partial.quantity,
          entryPrice: parseAmount(row.entry_price),
          exitPrice: parseAmount(exitPrice),
          margin,
          marginInitial,
          marginAsset: row.margin_asset,
          releaseSequence,
        });
        if (!plan.close) throw new FuturesError(plan.reason, plan.code, 400);

        if (plan.profit > 0n) {
          if (!settlingFromClosing) {
            this.requirePayoutGrade(markOrDark.mark, previous, at);
          }
          if (this.deps.profitSource == null) {
            throw new FuturesError(
              `Cannot realise ${formatAmount(plan.profit)} ${row.margin_asset} of profit — ${PROFIT_SOURCE_UNCONFIGURED}`,
              'trade.profit_source_unconfigured',
              403,
            );
          }
        }
        if (plan.fromInsurance > 0n) {
          const insurance = await checkInsuranceBound({
            assetId: row.margin_asset,
            fromInsurance: plan.fromInsurance,
            balance: (ref) => this.ledger.balance(ref),
          });
          if (!insurance.ok) {
            throw new FuturesError(`Cannot close through insurance shortfall — ${insurance.reason}`, INSURANCE_UNDERFUNDED, 409);
          }
        }
        await this.postClosePlan(tx, { userId, positionId: row.id, assetId: row.margin_asset, plan });

        const closedFull = plan.full;
        const [updated] = closedFull
          ? PositionRow.array().parse(
              await tx`
              UPDATE trade.positions p
              SET status = 'closed', closed_at = now(), updated_at = now(), closing_reason = NULL,
                  accepted_mark = ${exitPrice}, accepted_mark_at = ${at}
              FROM trade.markets m
              WHERE p.id = ${positionId} AND p.user_id = ${userId} AND p.status IN ('open', 'closing') AND m.id = p.market_id
              RETURNING p.*, m.symbol, m.contract_size
            `,
            )
          : PositionRow.array().parse(
              await tx`
              UPDATE trade.positions p
              SET size = ${formatAmount(plan.figures.remainQty)},
                  margin_current = ${formatAmount(plan.figures.remainMargin)},
                  margin_initial = ${formatAmount(plan.figures.remainInitial)},
                  margin_adjust_seq = ${releaseSequence},
                  accepted_mark = ${exitPrice},
                  accepted_mark_at = ${at},
                  updated_at = now()
              FROM trade.markets m
              WHERE p.id = ${positionId} AND p.user_id = ${userId} AND p.status IN ('open', 'closing') AND m.id = p.market_id
              RETURNING p.*, m.symbol, m.contract_size
            `,
            );
        if (!updated) throw new FuturesError('position changed underneath this close', 'trade.position_not_open', 409);
        const presented = presentPosition(updated, {
          markPrice: formatAmount(plan.exitPrice),
          realizedPnl: formatAmount(plan.realizedPnl),
        });
        await tx`
          INSERT INTO trade.position_close_intents (user_id, client_close_id, position_id, quantity, result)
          VALUES (
            ${userId},
            ${partial.clientCloseId},
            ${positionId},
            ${formatAmount(partial.quantity)},
            ${tx.json(presented as never)}
          )
        `;
        return {
          row: updated,
          extras: { markPrice: formatAmount(plan.exitPrice), realizedPnl: formatAmount(plan.realizedPnl) },
        };
      });
    } catch (err) {
      if (isLockTimeout(err)) {
        throw new FuturesError('another close of this position is already in flight — retry in a moment', 'trade.close_in_progress', 409);
      }
      throw err;
    }
  }

  async closeAll(userId: string, input: { clientBatchId: string; market?: string }): Promise<CloseAllResult> {
    const clientBatchId = input.clientBatchId.trim();
    if (clientBatchId.length === 0 || clientBatchId.length > 64) {
      throw new FuturesError('clientBatchId is required (1–64 chars)', 'trade.client_batch_id_required', 400);
    }
    const stored = CloseBatchRow.array().parse(
      await this.sql`
      SELECT result FROM trade.position_close_batches
      WHERE user_id = ${userId} AND client_batch_id = ${clientBatchId}
    `,
    );
    if (stored[0]) return stored[0].result;
    if (this.matched.matchingEnabled) this.refuseCloseAtMark();

    const market = input.market?.trim() || undefined;
    const open = await this.listOpen(userId, market);
    const ordered = [...open].sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
    const results: CloseAllItem[] = [];
    for (const pos of ordered) {
      if (!pos.id) continue;
      const [row] = PositionMaybeLotRow.array().parse(
        await this.sql`
        SELECT p.*, m.symbol, m.contract_size, m.lot_size
        FROM trade.positions p
        JOIN trade.markets m ON m.id = p.market_id
        WHERE p.id = ${pos.id} AND p.user_id = ${userId}
        LIMIT 1
      `,
      );
      if (!row || (row.status !== 'open' && row.status !== 'closing')) {
        results.push({ positionId: pos.id, status: 'refused', code: 'trade.position_not_open', reason: 'position is not open' });
        continue;
      }
      const mark = await this.tryMarkForMarking(row.market_id, row.symbol, this.now(), parseAmount(row.size));
      if (!mark.ok) {
        results.push({ positionId: pos.id, status: 'refused', code: mark.reason, reason: mark.detail });
        continue;
      }
      try {
        const closed = await this.closeQuantity(userId, pos.id, {
          quantity: parseAmount(row.size),
          clientCloseId: `${clientBatchId}:${pos.id}`,
        });
        results.push({
          positionId: pos.id,
          status: 'closed',
          realizedPnl: closed.realizedPnl,
          contracts: closed.contracts,
        });
      } catch (err) {
        const code = err instanceof FuturesError ? err.code : 'trade.close_refused';
        const reason = err instanceof Error ? err.message : 'close refused';
        results.push({ positionId: pos.id, status: 'refused', code, reason });
      }
    }
    const body: CloseAllResult = { results };
    await this.sql`
      INSERT INTO trade.position_close_batches (user_id, client_batch_id, market, result)
      VALUES (${userId}, ${clientBatchId}, ${market ?? null}, ${this.sql.json(body as never)})
      ON CONFLICT (user_id, client_batch_id) DO NOTHING
    `;
    const written = CloseBatchRow.array().parse(
      await this.sql`
      SELECT result FROM trade.position_close_batches
      WHERE user_id = ${userId} AND client_batch_id = ${clientBatchId}
    `,
    );
    return written[0]?.result ?? body;
  }

  async marginSummary(userId: string, asset?: string): Promise<MarginSummary> {
    const rows = PositionRow.array().parse(
      await this.sql`
      SELECT p.*, m.symbol, m.contract_size
      FROM trade.positions p
      JOIN trade.markets m ON m.id = p.market_id
      WHERE p.user_id = ${userId} AND p.status IN ('open', 'closing')
    `,
    );
    let haircutBps: number | null = null;
    try {
      haircutBps = requireOwnerHaircutBps(readOwnerHaircutBps());
    } catch {
      haircutBps = null;
    }
    const assets = new Set(rows.map((row) => row.margin_asset));
    if (assets.size > 1) return mixedAssetSummary(rows.length);
    let marginAsset: string | null = null;
    if (assets.size === 1) marginAsset = [...assets][0]!;
    else if (assets.size === 0 && asset !== undefined && (await this.isFuturesMarginAsset(asset))) marginAsset = asset;
    const available = marginAsset === null ? null : formatAmount((await this.ledger.balance(userAvailable(userId, marginAsset))).amount);
    const figures = marginAsset === null ? null : await this.collateralFigures(userId, marginAsset);
    if (figures) haircutBps = figures.haircutBps;
    const buyingPower = figures?.buyingPower == null ? null : formatAmount(figures.buyingPower);
    const listed = await Promise.all(rows.map((row) => this.presentListed(row)));
    return summarizeMargin({
      positions: listed.map((p) => ({
        initialMargin: p.initialMargin,
        maintenanceMargin: p.maintenanceMargin,
        collateral: p.collateral,
        unrealizedPnl: p.unrealizedPnl,
      })),
      available,
      haircutBps,
      buyingPower,
      asset: marginAsset,
    });
  }

  private async isFuturesMarginAsset(asset: string): Promise<boolean> {
    const rows = OneFlagRow.array().parse(
      await this.sql`
      SELECT 1 AS one FROM trade.markets WHERE kind = 'futures' AND quote_asset = ${asset} LIMIT 1
    `,
    );
    return rows.length > 0;
  }

  async readAccountMode(userId: string): Promise<AccountModeRead> {
    const rows = AccountModeRow.array().parse(
      await this.sql`
      SELECT mode, client_mode_id FROM trade.account_position_modes WHERE user_id = ${userId}
    `,
    );
    const row = rows[0];
    const stored: StoredAccountMode | null = row ? { mode: row.mode, source: 'stored', clientModeId: row.client_mode_id } : null;
    return presentAccountMode(stored);
  }

  async writeAccountMode(userId: string, input: { mode: unknown; clientModeId: string }): Promise<AccountModeRead> {
    const clientModeId = input.clientModeId.trim();
    if (clientModeId.length === 0 || clientModeId.length > 64) {
      throw new FuturesError('clientModeId is required (1–64 chars)', 'trade.client_mode_id_required', 400);
    }
    const currentRows = AccountModeRow.array().parse(
      await this.sql`
      SELECT mode, client_mode_id FROM trade.account_position_modes WHERE user_id = ${userId}
    `,
    );
    const openRows = CountTextRow.array().parse(
      await this.sql`
      SELECT count(*)::text AS n FROM trade.positions
      WHERE user_id = ${userId} AND status IN ('open', 'closing')
    `,
    );
    const decision = decideModeWrite({
      current: currentRows[0]?.mode ?? null,
      next: input.mode,
      openPositionCount: Number(openRows[0]?.n ?? '0'),
      sameClientKey: currentRows[0]?.client_mode_id === clientModeId,
    });
    if (!decision.ok) throw new FuturesError(decision.reason, decision.code, 400);
    if (decision.changed) {
      await this.sql`
        INSERT INTO trade.account_position_modes (user_id, mode, source, client_mode_id)
        VALUES (${userId}, ${decision.mode}, 'stored', ${clientModeId})
        ON CONFLICT (user_id) DO UPDATE
          SET mode = EXCLUDED.mode, source = 'stored', client_mode_id = EXCLUDED.client_mode_id, updated_at = now()
      `;
    }
    return this.readAccountMode(userId);
  }

  private async presentListed(row: PositionRow, extras?: PresentExtras): Promise<Position> {
    let markPrice = extras?.markPrice;
    let markReason = extras?.markReason ?? null;
    if (markPrice === undefined) {
      const got = await this.tryMarkForMarking(row.market_id, row.symbol, this.now(), parseAmount(row.size));
      if (!got.ok) {
        markPrice = null;
        markReason = got.reason === 'trade.mark_missing' ? 'mark_missing' : 'mark_unusable';
      } else {
        markPrice = formatAmount(got.mark.price);
        markReason = null;
      }
    }
    let maintenanceMargin = extras?.maintenanceMargin;
    let maintenanceReason = extras?.maintenanceReason ?? null;
    let liquidationPrice = extras?.liquidationPrice;
    let liquidationReason = extras?.liquidationReason ?? null;
    if (row.status === 'closed' || row.status === 'liquidated') {
      maintenanceMargin = null;
      maintenanceReason = 'position_closed';
      liquidationPrice = null;
      liquidationReason = 'position_closed';
    } else if (maintenanceMargin === undefined) {
      if (markPrice == null) {
        maintenanceMargin = null;
        maintenanceReason = markReason;
        liquidationPrice = null;
        liquidationReason = markReason;
      } else {
        const maint = await this.maintenanceAt(row, parseAmount(markPrice));
        maintenanceMargin = maint.amount;
        maintenanceReason = maint.reason;
        liquidationPrice = maint.liquidationPrice;
        liquidationReason = maint.liquidationReason;
      }
    }
    return presentPosition(row, {
      ...extras,
      markPrice,
      markReason,
      maintenanceMargin,
      maintenanceReason,
      ...(liquidationPrice === undefined ? {} : { liquidationPrice, liquidationReason }),
    });
  }

  private async maintenanceAt(
    row: PositionRow,
    markPrice: Amount,
  ): Promise<{ amount: string | null; reason: string | null; liquidationPrice: string | null; liquidationReason: string | null }> {
    const none = (reason: string) => ({ amount: null, reason, liquidationPrice: null, liquidationReason: reason });
    const ladder = this.deps.ladder;
    if (!ladder?.policy) return none('maintenance_policy_unset');
    let depthNotional: Amount | null;
    try {
      depthNotional = await ladder.depth.depthNotional({ marketId: row.market_id, side: row.side, symbol: row.symbol });
    } catch (err) {
      if (err instanceof FuturesLadderError) return none(err.code);
      return none('depth_unknown');
    }
    if (depthNotional == null || depthNotional <= 0n) return none('depth_unknown');
    try {
      const margin = parseAmount(row.margin_current ?? row.margin_initial);
      const liq = liquidationPriceFor({
        side: row.side,
        size: parseAmount(row.size),
        entryPrice: parseAmount(row.entry_price),
        margin,
        depthNotional,
        policy: ladder.policy,
      });
      const liquidation =
        liq.price === null
          ? { liquidationPrice: null, liquidationReason: liq.reason }
          : { liquidationPrice: formatAmount(liq.price), liquidationReason: null };
      const rung = planLadderRung({
        position: {
          positionId: row.id,
          userId: row.user_id,
          side: row.side,
          size: parseAmount(row.size),
          entryPrice: parseAmount(row.entry_price),
          margin: parseAmount(row.margin_current ?? row.margin_initial),
          marginAsset: row.margin_asset,
        },
        markPrice,
        depthNotional,
        policy: ladder.policy,
      });
      if (rung.action === 'refuse') return { amount: null, reason: rung.reason, ...liquidation };
      return { amount: formatAmount(rung.maintenanceRequired), reason: null, ...liquidation };
    } catch (err) {
      if (err instanceof FuturesLadderError) return none(err.code);
      throw err;
    }
  }
}

type ReduceOnlyOutcome = { refused: true; code: string; message: string } | { refused: false; position: Position };

function replayReduceOnly(outcome: ReduceOnlyOutcome): Position {
  if (outcome.refused) throw new FuturesError(outcome.message, outcome.code, 400);
  return outcome.position;
}

export interface CloseAllItem {
  readonly positionId: string;
  readonly status: 'closed' | 'refused';
  readonly code?: string;
  readonly reason?: string;
  readonly realizedPnl?: string | null;
  readonly contracts?: string | null;
}

export interface CloseAllResult {
  readonly results: readonly CloseAllItem[];
}

function isoOf(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function presentPosition(row: PositionRow, extras?: PresentExtras): Position {
  const size = extras?.closedSize != null ? parseAmount(extras.closedSize) : parseAmount(row.size);
  const entry = parseAmount(row.entry_price);
  const leverage = row.leverage == null ? null : parseAmount(row.leverage);
  const marginCurrent = parseAmount(row.margin_current ?? row.margin_initial);
  const marginInitial = parseAmount(row.margin_initial);
  const SCALE = 10n ** 18n;
  const notional = (size * entry) / SCALE;
  const opened = row.opened_at instanceof Date ? row.opened_at : new Date(row.opened_at);
  const liq = row.liq_price != null ? formatAmount(parseAmount(row.liq_price)) : (extras?.liquidationPrice ?? null);

  const markPrice = extras?.markPrice === undefined ? null : extras.markPrice;
  let markReason = extras?.markReason ?? null;
  if (markPrice != null) markReason = null;
  else if (markReason == null) {
    if (row.status === 'closing' && row.closing_reason === 'trade.mark_unusable') markReason = 'mark_unusable';
    else if (row.status === 'closing') markReason = 'mark_missing';
    else if (extras?.markPrice === undefined) markReason = 'mark_not_read';
    else markReason = 'mark_missing';
  }

  const settled = row.status === 'closed' || row.status === 'liquidated';

  let unrealized: Amount | null = null;
  let unrealizedReason: string | null = null;
  if (settled) unrealizedReason = 'position_closed';
  else if (markPrice == null) unrealizedReason = markReason;
  else {
    unrealized = unrealizedPnl(row.side, size, entry, parseAmount(markPrice));
  }

  let percentage: string | null = null;
  let percentageReason: string | null = null;
  if (settled) percentageReason = 'position_closed';
  else if (unrealized == null) percentageReason = unrealizedReason;
  else if (marginInitial <= 0n) percentageReason = 'initial_margin_missing';
  else percentage = formatAmount(positionPercentage(unrealized, marginInitial));

  let maintenanceMargin = extras?.maintenanceMargin === undefined ? null : extras.maintenanceMargin;
  let maintenanceReason = extras?.maintenanceReason ?? null;
  if (settled) {
    maintenanceMargin = null;
    maintenanceReason = 'position_closed';
  } else if (maintenanceMargin != null) maintenanceReason = null;
  else if (maintenanceReason == null) maintenanceReason = markReason;

  let contractSize: string | null = null;
  let contractReason: string | null = null;
  if (row.contract_size == null || row.contract_size.trim() === '') contractReason = 'contract_size_not_recorded';
  else contractSize = formatAmount(parseAmount(row.contract_size));

  const closedAt = isoOf(row.closed_at);
  let closedReason: string | null = null;
  if ((row.status === 'closed' || row.status === 'liquidated') && closedAt == null) closedReason = 'closed_at_not_recorded';

  const updatedAt = isoOf(row.updated_at);
  const updatedReason = updatedAt == null ? 'updated_at_not_recorded' : null;

  let realizedPnl = extras?.realizedPnl === undefined ? null : extras.realizedPnl;
  let realizedReason: string | null = null;
  if (extras?.realizedPnl !== undefined) {
    realizedReason =
      realizedPnl == null ? (row.status === 'closed' || row.status === 'liquidated' ? 'realized_pnl_not_recorded' : 'not_realized') : null;
  } else if (row.status === 'closed') {
    if (row.accepted_mark == null || row.accepted_mark.trim() === '') realizedReason = 'realized_pnl_not_recorded';
    else realizedPnl = formatAmount(unrealizedPnl(row.side, size, entry, parseAmount(row.accepted_mark)));
  } else if (row.status === 'liquidated') {
    realizedReason = 'realized_pnl_not_recorded';
  } else {
    realizedReason = 'not_realized';
  }

  const fieldReasons: Record<string, string> = {};
  if (markPrice == null && markReason) fieldReasons.markPrice = markReason;
  if (maintenanceMargin == null && maintenanceReason) fieldReasons.maintenanceMargin = maintenanceReason;
  if (liq == null) {
    const liquidationReason = settled ? 'position_closed' : (extras?.liquidationReason ?? maintenanceReason);
    if (liquidationReason) fieldReasons.liquidationPrice = liquidationReason;
  }
  if (unrealized == null && unrealizedReason) fieldReasons.unrealizedPnl = unrealizedReason;
  if (percentage == null && percentageReason) fieldReasons.percentage = percentageReason;
  if (contractSize == null && contractReason) fieldReasons.contractSize = contractReason;
  if (realizedPnl == null && realizedReason) fieldReasons.realizedPnl = realizedReason;
  if (closedAt == null && closedReason) fieldReasons.closedAt = closedReason;
  if (extras?.fees === null) fieldReasons.fees = 'fees_not_recorded';
  if (updatedAt == null && updatedReason) fieldReasons.updatedAt = updatedReason;

  return {
    id: row.id,
    symbol: row.symbol,
    timestamp: opened.getTime(),
    datetime: opened.toISOString(),
    openedAt: opened.toISOString(),
    clientOpenId: row.client_open_id ?? null,
    side: row.side,
    status: row.status,
    closingReason: row.status === 'closing' ? (row.closing_reason ?? null) : null,
    contracts: formatAmount(size),
    contractSize,
    entryPrice: formatAmount(entry),
    markPrice,
    notional: formatAmount(notional),
    leverage: leverage == null ? null : formatAmount(leverage),
    leverageReason: leverage == null ? 'leverage_not_recorded' : null,
    collateral: formatAmount(marginCurrent),
    initialMargin: formatAmount(marginInitial),
    maintenanceMargin,
    unrealizedPnl: unrealized == null ? null : formatAmount(unrealized),
    realizedPnl,
    liquidationPrice: liq,
    marginMode: row.margin_mode,
    percentage,
    closedAt,
    updatedAt,
    ...(extras?.fees !== undefined ? { fees: extras.fees } : {}),
    ...(extras?.replayed === true ? { replayed: true } : {}),
    fieldReasons,
  };
}

export function storedEntryAfterFill(
  position: { readonly size: Amount; readonly entryPrice: Amount },
  fill: { readonly effect: 'open' | 'reduce'; readonly qty: Amount; readonly price: Amount },
): { size: Amount; entryPrice: Amount } {
  if (fill.qty <= 0n) {
    throw new FuturesError(`fill qty must be greater than zero, got ${formatAmount(fill.qty)}`, 'trade.size_invalid', 400);
  }
  if (fill.effect === 'reduce') {
    if (fill.qty > position.size) {
      throw new FuturesError('a reducing fill is larger than the position', 'trade.size_invalid', 400);
    }
    return { size: (position.size - fill.qty) as Amount, entryPrice: position.entryPrice };
  }
  if (fill.price <= 0n) {
    throw new FuturesError('an opening fill needs a positive price', 'trade.invalid_price', 400);
  }
  const newSize = (position.size + fill.qty) as Amount;
  if (position.size === 0n) return { size: newSize, entryPrice: fill.price };
  const entry = ((position.size * position.entryPrice + fill.qty * fill.price) / newSize) as Amount;
  return { size: newSize, entryPrice: entry };
}

export function entryFromOpeningFills(
  fills: readonly { readonly qty: Amount; readonly price: Amount }[],
  callerPrice?: Amount,
): { size: Amount; entryPrice: Amount } {
  if (callerPrice != null && fills.length === 0) {
    throw new FuturesError('a caller-supplied price is not stored as the entry', 'trade.invalid_price', 400);
  }
  let position: { size: Amount; entryPrice: Amount } = { size: 0n as Amount, entryPrice: 0n as Amount };
  for (const fill of fills) {
    position = storedEntryAfterFill(position, { effect: 'open', qty: fill.qty, price: fill.price });
  }
  return position;
}
