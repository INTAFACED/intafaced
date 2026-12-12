import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { claimRow } from '@intafaced/db';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import {
  formatAmount,
  MoneyError,
  parseAmount,
  positionCollateralAccount,
  refusedWith,
  userAvailable,
  type Amount,
} from '@intafaced/ledger-client';
import type { TradeLedger } from '../trade-ledger.js';
import type { EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { checkCloseQuantity } from './desk-quantity.js';
import { checkLeverage, LEVERAGE_STEP } from './initial-margin.js';
import { checkCollateralClassForMargin, checkMarginModeForFuturesOpen, UNSUPPORTED_COLLATERAL_CLASS } from './margin-mode.js';
import { HAIRCUT_CREDIT_SHORT, HAIRCUT_UNSET } from './haircut-credit.js';
import { openOrderDoor, riskPass } from './overload.js';
import {
  checkOpenAdmission,
  LIMIT_MAX_ORDER,
  limitAmount,
  PRETRADE_LIMIT_HTTP_STATUS,
  resolveAdmissionLimits,
  withinLimits,
  type PreTradeRefusal,
} from './pretrade-limits.js';
import { assertDatedFuturesTradable, DATED_FUTURES_EXPIRED } from './dated-futures.js';
import type { DatedSettlementRestingOrderFailure, DatedSettlementRestingOrdersCancelResult } from './dated-futures-settlement.js';
import { callKey, futuresLossCall, futuresReleaseCall } from './close-calls.js';
import { futuresOrderApplyCall, futuresOrderHoldCall, futuresOrderReleaseCall } from './margin-recipe-calls.js';
import { CLEARING_POT_SHORT, payOrOweProfit } from './futures-payouts.js';
import type { DerivativesAccessGate } from './derivatives-access.js';
import { unconfirmedTierRefusal, type RiskTierCrossing } from './risk-tier-confirm.js';
import { OI_LIMIT_UNSET, openInterestRefusal, type OpenInterestRoom } from './open-interest-limits.js';
import { checkInsuranceBound, INSURANCE_UNDERFUNDED, recipeInsuranceAccount } from './insurance-bound.js';
import { matchedOrderIdFor, matchedSlotPositionIdFor } from './ids.js';
import { defaultLiquidationId } from './liquidation-tick.js';
import type { LiquidationBookInput, LiquidationBookResult, MatchedLiquidationPort } from './matched-liquidation.js';
import type { IncreasingOrderBook } from './liquidation-tick.js';
import {
  FUTURES_PRICE_BAND_UNSET,
  bankruptcyPrice,
  feeSplit,
  fillFee,
  fillMargin,
  fillWithinLimit,
  limitWithinBand,
  liquidationLimit,
  marketReduceLimit,
  orderFeeReserve,
  orderHoldAmount,
  planLiquidationFill,
  planLiquidationSettlement,
  planReduceFill,
  bandFractionOf,
  priceBandAround,
  liquidationSettlementRoot,
  protectiveLimit,
  marketOpenLimit,
  correctToBand,
  splitPlan,
  SPLIT_MAX_CHILDREN,
  honouredSlippageCapBps,
  reduceFillProfitId,
  reduceFillCalls,
  reducingSide,
  weightedEntry,
  withinBankruptcy,
  type FeeRates,
  type FeeRole,
  type OrderSide,
  liquidationClientOrderId,
  type PositionSide,
  type PriceBand,
} from './matched-order-plan.js';
import { assertEmailProved, type EmailProofSource } from '../spot/email-proof.js';
import { FeeScheduleError } from '../spot/fee-schedule.js';

export class MatchedOrderError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'MatchedOrderError';
  }
}

export const FILL_WAIT_CODES: readonly string[] = [
  'trade.liquidation_in_progress',
  'trade.position_under_review',
  'trade.futures_fill_in_progress',
  'trade.margin_adjustment_in_progress',
  'trade.funding_in_progress',
  INSURANCE_UNDERFUNDED,
];

function fillMustWait(err: unknown): err is MatchedOrderError {
  return err instanceof MatchedOrderError && FILL_WAIT_CODES.includes(err.code);
}

export const MATCHED_FILL_RETRY_BATCH = 200;

const FUTURES_FILL_CROSSES_ORDER_PATHS = 'trade.futures_fill_crosses_order_paths';

export const FUTURES_REDUCE_ONLY_NO_POSITION = 'trade.futures_reduce_only_no_position';
export const FUTURES_REDUCE_ONLY_EXCEEDS_POSITION = 'trade.futures_reduce_only_exceeds_position';
const FUTURES_ONE_CLOSING_ORDER = 'trade.futures_one_closing_order';
const FUTURES_REDUCE_PAST_BANKRUPTCY = 'trade.futures_reduce_past_bankruptcy';
const FUTURES_REDUCE_BANKRUPTCY_OUTSIDE_BAND = 'trade.futures_reduce_bankruptcy_outside_band';
const FUTURES_ONE_WAY_FLIP_REFUSED = 'trade.futures_one_way_flip_refused';
const FUTURES_REDUCE_FILL_UNMATCHED = 'trade.futures_reduce_fill_unmatched';

export const MATCHED_ORDER_STATUSES = [
  'pending',
  'held',
  'submitting',
  'open',
  'filled',
  'cancelled',
  'rejected',
  'refused',
  'submit_unknown',
] as const;
export type MatchedOrderStatus = (typeof MATCHED_ORDER_STATUSES)[number];
export const MATCHED_ORDER_FINAL = {
  pending: false,
  held: false,
  submitting: false,
  open: false,
  filled: true,
  cancelled: true,
  rejected: true,
  refused: true,
  submit_unknown: false,
} as const satisfies Record<MatchedOrderStatus, boolean>;

export const FUTURES_ORDER_ORIGINS = ['user', 'stop', 'take_profit', 'stop_loss', 'trailing_stop', 'liquidation', 'reverse'] as const;
export type FuturesOrderOrigin = (typeof FUTURES_ORDER_ORIGINS)[number];
const CONDITIONAL_ORDER_ORIGINS = ['stop', 'take_profit', 'stop_loss', 'trailing_stop'] as const;
export type ConditionalOrderOrigin = (typeof CONDITIONAL_ORDER_ORIGINS)[number];

export const ORDER_LABEL_PATTERN = /^[A-Za-z0-9._:-]{1,36}$/;
export const ORDER_LABEL_INVALID = 'trade.order_label_invalid';
const FUTURES_ORDER_NOT_CANCELLABLE = 'trade.futures_order_not_cancellable';

export interface PlaceMatchedOrderInput {
  readonly userId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  readonly type: 'limit' | 'market';
  readonly qty: Amount;
  readonly limitPrice?: Amount;
  readonly leverage: Amount;
  readonly clientOrderId: string;
  readonly reduceOnly?: boolean;
  readonly marginMode?: 'isolated';
  readonly collateralClass?: unknown;
  readonly priceCorrection?: unknown;
  readonly confirmTier?: number;
  readonly orderLabel?: string;
  readonly origin?: { readonly kind: FuturesOrderOrigin; readonly ref?: string | null };
}

export interface FuturesOrderQuery {
  readonly scope: 'open' | 'history' | 'all';
  readonly limit: number;
  readonly symbol?: string | null;
  readonly label?: string | null;
  readonly origin?: FuturesOrderOrigin | null;
  readonly status?: MatchedOrderStatus | null;
  readonly before?: string | null;
}

export type FuturesOrderListed = MatchedOrderView & { readonly symbol: string; readonly createdAt: string };

export interface SplitPlacement {
  readonly parts: number;
  readonly orders: MatchedOrderView[];
  readonly stopped: { readonly child: number; readonly code: string; readonly message: string } | null;
}

export interface MatchedOrderView {
  readonly orderId: string;
  readonly clientOrderId: string;
  readonly marketId: string;
  readonly userId: string;
  readonly side: OrderSide;
  readonly type: 'limit' | 'market';
  readonly qty: string;
  readonly limitPrice: string;
  readonly markPrice: string;
  readonly bandLow: string;
  readonly bandHigh: string;
  readonly holdAmount: string;
  readonly filledQty: string;
  readonly appliedAmount: string;
  readonly releasedAmount: string;
  readonly feesPaid: string;
  readonly status: MatchedOrderStatus;
  readonly refusalCode: string | null;
  readonly reduceOnly: boolean;
  readonly positionId: string | null;
  readonly bankruptcyPrice: string | null;
  readonly origin: FuturesOrderOrigin;
  readonly originRef: string | null;
  readonly orderLabel: string | null;
}

interface FillShare {
  readonly marketId: string;
  readonly orderId: string;
  readonly sequence: number;
  readonly price: Amount;
  readonly qty: Amount;
  readonly role: FeeRole;
}

export interface MatchedFillEvent {
  readonly marketId: string;
  readonly makerOrderId: string;
  readonly takerOrderId: string;
  readonly price: string;
  readonly qty: string;
  readonly sequence: number;
}

export interface MatchedOrdersDeps {
  readonly sql: Sql;
  readonly ledger: TradeLedger;
  readonly matching: MatchingClient | null;
  readonly enabled: boolean;
  readonly priceBand: Amount | null;
  readonly priceBandFor?: (marketId: string) => Promise<Amount>;

  readonly maxLeverage: Amount | null;
  readonly now: () => Date;
  readonly markFor: (marketId: string, symbol: string, at: Date, size: Amount | null) => Promise<Amount>;
  readonly assertPositionIdle: (positionId: string) => Promise<void>;
  readonly assertDerivativesAccess?: DerivativesAccessGate | null;
  readonly emailProof?: EmailProofSource;
  readonly assertOpeningAllowed?: (userId: string) => Promise<void>;
  readonly lifecycleProof: ((marketId: string) => Promise<LifecycleAdmissionProof>) | null;
  readonly admission?: TradingAdmissionPort;
  readonly publishPosition?: (positionId: string) => Promise<void>;
  readonly feeRates: ((userId: string) => Promise<FeeRates>) | null;
  readonly assertCollateralCredit?: (input: { userId: string; asset: string; additionalHold?: Amount }) => Promise<void>;
  readonly slippageCapBps?: (marketId: string) => Promise<number | null>;
  readonly riskTier?: (input: {
    readonly userId: string;
    readonly marketId: string;
    readonly symbol: string;
    readonly side: PositionSide;
    readonly qty: Amount;
    readonly mark: Amount;
    readonly excludeOrderId?: string;
    readonly depthNotional?: Amount;
  }) => Promise<RiskTierCrossing>;
  readonly openInterest?: (input: {
    readonly userId: string;
    readonly marketId: string;
    readonly symbol: string;
    readonly lotSize: Amount | null;
    readonly excludeOrderId?: string;
  }) => Promise<OpenInterestRoom>;
}

interface TierContext {
  readonly confirmTier?: number | undefined;
  readonly depthNotional?: Amount | undefined;
}

export const OrderRow = z.object({
  id: z.string(),
  user_id: z.string(),
  market_id: z.string(),
  client_order_id: z.string(),
  side: z.enum(['buy', 'sell']),
  order_type: z.enum(['limit', 'market']),
  qty: z.string(),
  limit_price: z.string(),
  mark_price: z.string(),
  band_low: z.string(),
  band_high: z.string(),
  leverage: z.string(),
  hold_asset: z.string(),
  filled_qty: z.string(),
  adverse_num: z.string(),
  applied_amount: z.string(),
  released_amount: z.string(),
  engine_filled_qty: z.string().nullable(),
  status: z.enum(MATCHED_ORDER_STATUSES),
  refusal_code: z.string().nullable(),
  reduce_only: z.boolean(),
  position_id: z.string().nullable(),
  bankruptcy_price: z.string().nullable(),
  liquidation_rung_id: z.string().nullable(),
  origin: z.enum(FUTURES_ORDER_ORIGINS),
  origin_ref: z.string().nullable(),
  order_label: z.string().nullable(),
  maker_fee_bps: z.string(),
  taker_fee_bps: z.string(),
  fee_charged: z.string(),
});
export type OrderRow = z.infer<typeof OrderRow>;

const ListedOrderRow = OrderRow.extend({ symbol: z.string(), created_at: z.date() });

const FillRow = z.object({
  fill_key: z.string(),
  order_id: z.string(),
  market_id: z.string(),
  engine_sequence: z.string(),
  position_id: z.string(),
  qty: z.string(),
  price: z.string(),
  amount: z.string(),
  new_filled: z.string(),
  new_adverse: z.string(),
  new_applied: z.string(),
  state: z.enum(['pending', 'applied']),
  kind: z.enum(['open', 'reduce']),
  realized_pnl: z.string().nullable(),
  loss_from_margin: z.string().nullable(),
  loss_from_insurance: z.string().nullable(),
  loss_unbooked: z.string().nullable(),
  profit: z.string().nullable(),
  margin_release: z.string().nullable(),
  pot_out: z.string().nullable(),
  initial_out: z.string().nullable(),
  closes_position: z.boolean().nullable(),
  fee: z.string(),
  fee_waived: z.string(),
  fee_role: z.enum(['maker', 'taker']).nullable(),
});
type FillRow = z.infer<typeof FillRow>;

const PositionRowLite = z.object({
  id: z.string(),
  user_id: z.string(),
  market_id: z.string(),
  side: z.enum(['long', 'short']),
  status: z.string(),
  size: z.string(),
  entry_price: z.string(),
  leverage: z.string().nullable(),
  margin_initial: z.string(),
  margin_current: z.string(),
  margin_asset: z.string(),
  margin_adjust_request: z.string().nullable(),
});
type PositionRowLite = z.infer<typeof PositionRowLite>;

function leverageOf(row: { leverage: string | null }): Amount {
  if (row.leverage === null) throw new MoneyError('Amount must be a decimal string, got object');
  return parseAmount(row.leverage);
}

const MarketRow = z.object({
  id: z.string(),
  symbol: z.string(),
  kind: z.string(),
  status: z.string(),
  base_asset: z.string(),
  quote_asset: z.string(),
  lot_size: z.string().nullable(),
  futures_contract_style: z.enum(['perpetual', 'dated']).nullable(),
  futures_expiry_at: z.date().nullable(),
  futures_settlement_fixing: z.string().nullable(),
});
type MarketRow = z.infer<typeof MarketRow>;

const IdRow = z.object({ id: z.string() });
const OneRow = z.object({ n: z.number() });
const CountTextRow = z.object({ n: z.string() });
const ReduceOnlyRow = z.object({ reduce_only: z.boolean() });
const StateRow = z.object({ state: z.string() });
const BookSettlementPlan = z.object({ fromInsurance: z.string(), release: z.string(), profit: z.string() });
const RungSettlementRow = z.object({ state: z.string(), book_settlement: BookSettlementPlan.nullable() });
const StatusSizeRow = z.object({ status: z.string(), size: z.string() });
const IntRow = z.object({ n: z.number() });
const ModeRow = z.object({ mode: z.string() });
const WhatRow = z.object({ what: z.string() });
const StatusRow = z.object({ status: z.string() });
const PositionIdRow = z.object({ position_id: z.string() });
const LiquidationIdRow = z.object({ liquidation_id: z.string() });
const LotSizeRow = z.object({ lot_size: z.string().nullable() });
const MarketSymbolRow = z.object({ market_id: z.string(), symbol: z.string() });
const PositionHoldRow = z.object({
  live_rung: z.boolean(),
  adl_planned: z.boolean(),
  parked: z.boolean(),
  adjusting: z.boolean(),
  funding_in_progress: z.boolean(),
});
const LiquidationSumsRow = z.object({ qty: z.string(), pnl: z.string(), from_margin: z.string() });
const ReduceClaimRow = z.object({
  id: z.string(),
  origin: z.string(),
  qty: z.string(),
  filled_qty: z.string(),
  engine_filled_qty: z.string().nullable(),
  status: z.string(),
});
const SlotRow = z.object({ id: z.string(), leverage: z.string().nullable() });
const PositionSizeRow = z.object({ id: z.string(), status: z.string(), size: z.string() });
const PositionMarginRow = z.object({
  id: z.string(),
  size: z.string(),
  entry_price: z.string(),
  margin_initial: z.string(),
  margin_current: z.string(),
  status: z.string(),
});
const IncreasingOrderRow = z.object({ id: z.string(), side: z.enum(['buy', 'sell']), reduce_only: z.boolean() });

const ORDER_TERMINAL: readonly string[] = ['filled', 'cancelled', 'rejected', 'refused'];

function lotOf(market: MarketRow): Amount | null {
  return market.lot_size == null ? null : parseAmount(market.lot_size);
}

/**
 * External: A matched futures order id is a uuid. The engine also names orders that are not (spot OCO legs are
 * `<parentId>:tp` and `<parentId>:sl`), and comparing one of those with the uuid column fails in Postgres (22P02)
 * before the spot path runs, so the routing lookups only ask about ids that can be ours.
 */
const ORDER_ID_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mayBeMatchedOrderId = (id: string): boolean => ORDER_ID_UUID.test(id);
const LIVE_OR_UNKNOWN: readonly string[] = ['held', 'submitting', 'open', 'submit_unknown'];

export function holdOf(order: OrderRow): Amount {
  return marginHoldOf(order) + feeReserveOf(order);
}

function marginHoldOf(order: OrderRow): Amount {
  if (order.reduce_only) return 0n;
  return orderHoldAmount({
    side: order.side,
    qty: parseAmount(order.qty),
    limit: parseAmount(order.limit_price),
    mark: parseAmount(order.mark_price),
    leverage: parseAmount(order.leverage),
  });
}

function ratesOf(order: OrderRow): FeeRates {
  return { makerBps: Number(order.maker_fee_bps), takerBps: Number(order.taker_fee_bps) };
}

function feeReserveOf(order: OrderRow): Amount {
  if (order.reduce_only) return 0n;
  return orderFeeReserve({
    side: order.side,
    qty: parseAmount(order.qty),
    limit: parseAmount(order.limit_price),
    bandHigh: parseAmount(order.band_high),
    rates: ratesOf(order),
  });
}

function assertWithinHold(order: OrderRow, applied: Amount, feeCharged: Amount, released: Amount): void {
  if (applied <= marginHoldOf(order) && feeCharged <= feeReserveOf(order) && applied + feeCharged + released <= holdOf(order)) return;
  refuse('trade.futures_hold_exceeded', `order ${order.id} would use more than the margin it holds`, 500);
}

function engineFilled(order: OrderRow): Amount | null {
  if (order.status === 'filled') return parseAmount(order.qty);
  if (order.status === 'refused') return 0n;
  return order.engine_filled_qty == null ? null : parseAmount(order.engine_filled_qty);
}

function assertFillFits(order: OrderRow, sequence: number, qty: Amount): void {
  const cap = engineFilled(order) ?? parseAmount(order.qty);
  if (parseAmount(order.filled_qty) + qty <= cap) return;
  if (parseAmount(order.released_amount) > 0n) {
    refuse(
      'trade.futures_hold_released',
      `order ${order.id} is ${order.status}: its hold was released, so a later fill cannot be funded — this needs an operator`,
      409,
    );
  }
  refuse('trade.futures_overfill', `fill ${sequence} would overfill order ${order.id}`, 500);
}

function assertReduceFillFits(
  order: OrderRow,
  position: { id: string; status: string; size: string } | undefined,
  sequence: number,
  qty: Amount,
): asserts position is { id: string; status: string; size: string } {
  if (!position || position.status !== 'open') {
    refuse(
      FUTURES_REDUCE_FILL_UNMATCHED,
      `reduce fill ${sequence} of order ${order.id}: position ${order.position_id} is ${position?.status ?? 'missing'} — this needs an operator`,
      500,
    );
  }
  if (qty > parseAmount(position.size)) {
    refuse(
      FUTURES_REDUCE_FILL_UNMATCHED,
      `reduce fill ${sequence} of order ${order.id} is larger than position ${position.id} — this needs an operator`,
      500,
    );
  }
}

function positionSideOf(side: OrderSide): 'long' | 'short' {
  return side === 'buy' ? 'long' : 'short';
}

function presentOrder(row: OrderRow): MatchedOrderView {
  return {
    orderId: row.id,
    clientOrderId: row.client_order_id,
    marketId: row.market_id,
    userId: row.user_id,
    side: row.side,
    type: row.order_type,
    qty: formatAmount(parseAmount(row.qty)),
    limitPrice: formatAmount(parseAmount(row.limit_price)),
    markPrice: formatAmount(parseAmount(row.mark_price)),
    bandLow: formatAmount(parseAmount(row.band_low)),
    bandHigh: formatAmount(parseAmount(row.band_high)),
    holdAmount: formatAmount(holdOf(row)),
    filledQty: formatAmount(parseAmount(row.filled_qty)),
    appliedAmount: formatAmount(parseAmount(row.applied_amount)),
    releasedAmount: formatAmount(parseAmount(row.released_amount)),
    feesPaid: formatAmount(parseAmount(row.fee_charged)),
    status: row.status,
    refusalCode: row.refusal_code,
    reduceOnly: row.reduce_only,
    positionId: row.position_id,
    bankruptcyPrice: row.bankruptcy_price == null ? null : formatAmount(parseAmount(row.bankruptcy_price)),
    origin: row.origin,
    originRef: row.origin_ref,
    orderLabel: row.order_label,
  };
}

const limitRefused = (refusal: PreTradeRefusal, status: number) => new MatchedOrderError(refusal.message, refusal.code, status);

function refuse(code: string, message: string, status = 400): never {
  throw new MatchedOrderError(message, code, status);
}

async function refuseIfPositionBusy(sql: Sql | TransactionSql, positionId: string, ownRungId: string | null = null): Promise<void> {
  const [hold] = PositionHoldRow.array().parse(
    await sql`
    SELECT
      EXISTS (SELECT 1 FROM trade.positions p
               WHERE p.id = ${positionId} AND p.margin_adjust_request IS NOT NULL) AS adjusting,
      EXISTS (SELECT 1 FROM trade.liquidation_rungs r
               WHERE r.position_id = ${positionId} AND r.state IN ('planned', 'posted')
                 AND r.rung_id IS DISTINCT FROM ${ownRungId}::uuid) AS live_rung,
      EXISTS (SELECT 1 FROM trade.futures_adl_pairs q
               WHERE q.state = 'planned' AND (q.bankrupt_position_id = ${positionId} OR q.candidate_position_id = ${positionId})) AS adl_planned,
      EXISTS (SELECT 1 FROM trade.funding_period_membership m
               WHERE ${positionId}::text = ANY(m.member_position_ids)
                 AND NOT EXISTS (SELECT 1 FROM trade.funding_periods fp WHERE fp.period_id = m.period_id)) AS funding_in_progress,
      (COALESCE((SELECT r.state FROM trade.liquidation_rungs r WHERE r.position_id = ${positionId}
                  ORDER BY r.created_at DESC, r.rung_id DESC LIMIT 1), '') = 'abandoned'
        OR EXISTS (SELECT 1 FROM trade.liquidation_attempts a WHERE a.liquidation_id = ${defaultLiquidationId(positionId)})) AS parked
  `,
  );
  if (hold?.live_rung || hold?.adl_planned) {
    refuse('trade.liquidation_in_progress', `position ${positionId} is being liquidated or deleveraged — the fill waits for it`, 409);
  }
  if (hold?.parked) {
    refuse('trade.position_under_review', `position ${positionId} is under review — the fill waits until support resolves it`, 409);
  }
  if (hold?.adjusting) {
    refuse(
      'trade.margin_adjustment_in_progress',
      `position ${positionId} has a margin adjustment in flight — the fill waits until it finishes`,
      409,
    );
  }
  if (hold?.funding_in_progress && ownRungId === null) {
    refuse(
      'trade.funding_in_progress',
      `position ${positionId} is in an unsettled funding period — the fill waits until funding finishes`,
      409,
    );
  }
}

async function liquidationFillsSoFar(
  sql: Sql | TransactionSql,
  orderId: string,
): Promise<{ qty: Amount; pnl: Amount; fromMargin: Amount }> {
  const [row] = LiquidationSumsRow.array().parse(
    await sql`
    SELECT COALESCE(sum(qty), 0)::text AS qty, COALESCE(sum(realized_pnl), 0)::text AS pnl,
           COALESCE(sum(loss_from_margin), 0)::text AS from_margin
      FROM trade.futures_order_fills
     WHERE order_id = ${orderId} AND kind = 'reduce' AND state = 'applied'
  `,
  );
  return { qty: parseAmount(row!.qty), pnl: parseAmount(row!.pnl), fromMargin: parseAmount(row!.from_margin) };
}

async function refuseIfPositionHasPendingFill(tx: Sql | TransactionSql, positionId: string, kind: 'any' | 'reduce'): Promise<void> {
  const [pending] = OneRow.array().parse(
    await tx`
    SELECT 1 AS n FROM trade.futures_order_fills
     WHERE position_id = ${positionId} AND state = 'pending' AND (${kind} = 'any' OR kind = 'reduce')
     LIMIT 1
  `,
  );
  if (pending) {
    refuse('trade.futures_fill_in_progress', `another fill on position ${positionId} is still being recorded — retry in a moment`, 409);
  }
}

export async function reservedReduceQty(tx: Sql | TransactionSql, positionId: string): Promise<Amount> {
  return (await reducingClaims(tx, positionId)).reserved;
}

async function reducingClaims(
  tx: Sql | TransactionSql,
  positionId: string,
): Promise<{ reserved: Amount; claims: { id: string; origin: string; status: string; left: Amount }[] }> {
  const rows = ReduceClaimRow.array().parse(
    await tx`
    SELECT id, origin, qty, filled_qty, engine_filled_qty, status FROM trade.futures_orders
     WHERE position_id = ${positionId} AND reduce_only AND status NOT IN ('refused', 'rejected')
     ORDER BY created_at, id
  `,
  );
  let reserved = 0n;
  const claims: { id: string; origin: string; status: string; left: Amount }[] = [];
  for (const r of rows) {
    const cap =
      r.status === 'filled' ? parseAmount(r.qty) : r.engine_filled_qty == null ? parseAmount(r.qty) : parseAmount(r.engine_filled_qty);
    const left = cap - parseAmount(r.filled_qty);
    if (left > 0n) {
      reserved += left;
      claims.push({ id: r.id, origin: r.origin, status: r.status, left });
    }
  }
  return { reserved, claims };
}

export async function orderFills(tx: Sql | TransactionSql, orderId: string): Promise<{ settled: Amount; engine: Amount | null } | null> {
  const [row] = OrderRow.array().parse(await tx`SELECT * FROM trade.futures_orders WHERE id = ${orderId}`);
  return row ? { settled: parseAmount(row.filled_qty), engine: engineFilled(row) } : null;
}

function oppositeSide(side: PositionSide): PositionSide {
  return side === 'long' ? 'short' : 'long';
}

const WaitRow = z.object({
  market_id: z.string(),
  engine_sequence: z.string(),
  maker_order_id: z.string(),
  taker_order_id: z.string(),
  price: z.string(),
  qty: z.string(),
});
type WaitRow = z.infer<typeof WaitRow>;

export class MatchedFuturesOrders {
  constructor(private readonly deps: MatchedOrdersDeps) {}

  private async bandInForce(marketId: string, staticBand: Amount): Promise<Amount> {
    return this.deps.priceBandFor ? this.deps.priceBandFor(marketId) : staticBand;
  }

  get matchingEnabled(): boolean {
    return this.deps.enabled;
  }

  private async openingLimit(
    input: PlaceMatchedOrderInput,
    marketId: string,
    mark: Amount,
    band: Amount,
  ): Promise<{ bandAt: PriceBand; limit: Amount }> {
    const bandAt: PriceBand = priceBandAround(mark, band);
    let limit: Amount;
    if (input.type === 'market') {
      if (this.deps.slippageCapBps) {
        const cap = honouredSlippageCapBps(await this.deps.slippageCapBps(marketId));
        if (cap === null) {
          refuse(
            'trade.slippage_cap_unset',
            'no slippage cap is published for this market, so a market open has no protection price; use a limit',
            503,
          );
        }
        limit = marketOpenLimit(input.side, mark, bandAt, cap);
      } else {
        limit = protectiveLimit(input.side, bandAt);
      }
    } else {
      limit = input.priceCorrection === 'adjust' ? correctToBand(input.limitPrice as Amount, bandAt) : (input.limitPrice as Amount);
    }
    if (!limitWithinBand(limit, bandAt)) {
      refuse(
        'trade.futures_price_outside_band',
        `the limit is outside the price band around the mark (${formatAmount(bandAt.low)} to ${formatAmount(bandAt.high)}); send priceCorrection adjust to move it to the edge`,
        400,
      );
    }
    return { bandAt, limit };
  }

  async placeSplit(
    principal: Principal,
    input: PlaceMatchedOrderInput,
    context: { readonly region?: string | null } = {},
  ): Promise<SplitPlacement> {
    if (!this.deps.enabled) {
      refuse('trade.futures_matching_disabled', 'futures orders through the matching engine are switched off on this deployment', 503);
    }
    if (principal.userId !== input.userId) refuse('auth.credential_denied', 'the order must be placed by its own account', 403);
    if (input.reduceOnly === true) {
      refuse('trade.split_opening_only', 'only an opening order is split; a reduce-only order closes what is already open');
    }
    const base = input.clientOrderId?.trim() ?? '';
    if (base.length === 0) refuse('trade.client_order_id_required', 'clientOrderId is required: each child is keyed by it');
    const tag = splitRequestTag(input);
    const key = (n: number) => `${base}:${n}:${tag}`;
    if (key(SPLIT_MAX_CHILDREN).length > 64) {
      refuse('trade.client_order_id_required', `clientOrderId is too long to key the children (64 chars with the ":<n>:${tag}" suffix)`);
    }
    refuseMalformedOrder(input);
    if (this.deps.maxLeverage == null || this.deps.maxLeverage <= 0n) {
      refuse('trade.leverage_cap_unset', 'the leverage cap is unset on this deployment — refuse rather than invent one');
    }
    const leverageCheck = checkLeverage(input.leverage, this.deps.maxLeverage);
    if (!leverageCheck.ok) refuse(leverageCheck.code ?? 'trade.leverage_invalid', leverageCheck.reason ?? 'leverage refused');
    const resolved = resolveAdmissionLimits();
    if ('refusal' in resolved) throw new MatchedOrderError(resolved.refusal.message, resolved.refusal.code, 400);
    const maxOrder = resolved.limits.maxOrder;
    const band = this.deps.priceBand;
    if (band === null) {
      refuse(FUTURES_PRICE_BAND_UNSET, 'the futures price band is unset on this deployment — the owner names it; nothing is invented');
    }
    const market = await this.loadMarket(input.symbol);
    const inForce = await this.bandInForce(market.id, band);
    const lotSize = market.lot_size == null ? null : parseAmount(market.lot_size);
    const lot = checkCloseQuantity({ quantity: input.qty, size: input.qty, lotSize });
    if (!lot.ok) refuse(lot.code, lot.reason);

    if (await this.findOrderByClientId(input.userId, input.symbol, base)) {
      refuse('trade.client_order_id_conflict', 'this clientOrderId names a single order, not a split', 409);
    }
    const children = await this.findSplitChildren(input.userId, market.id, base);
    if (children.some((row) => row.tag !== tag)) {
      refuse('trade.client_order_id_conflict', 'this clientOrderId names a different split order', 409);
    }
    const placedByKey = new Map(children.map((row) => [row.row.client_order_id, row.row]));
    const first = placedByKey.get(key(1));
    const mark = await this.deps.markFor(market.id, market.symbol, this.deps.now(), null);
    const plan =
      maxOrder === null
        ? { ok: true as const, parts: [input.qty] }
        : splitPlan({
            qty: input.qty,
            sizedAt: priceBandAround(mark, inForce).high,
            maxOrderNotional: limitAmount(maxOrder),
            lotSize,
            ...(first ? { childSize: parseAmount(first.qty) } : {}),
          });
    if (!plan.ok) {
      refuse(
        LIMIT_MAX_ORDER,
        plan.reason === 'lot_over_cap'
          ? `one lot at the mark is already above the max-order limit of ${maxOrder} ${market.quote_asset}`
          : `the order would take ${plan.children} orders of at most ${maxOrder} ${market.quote_asset} each, and one request places at most ${SPLIT_MAX_CHILDREN}`,
        PRETRADE_LIMIT_HTTP_STATUS,
      );
    }
    const ids = plan.parts.map((_, n) => key(n + 1));

    const waiting = plan.parts.filter((_, n) => !placedByKey.has(ids[n]!));
    if (waiting.length > 0) {
      const total = waiting.reduce((sum, part) => sum + part, 0n);
      const pretrade = await checkOpenAdmission({
        sql: this.deps.sql,
        userId: input.userId,
        marketId: market.id,
        quoteAsset: market.quote_asset,
        side: positionSideOf(input.side),
        size: total,
        orderSize: plan.parts[0],
        entryPrice: mark,
        positionMode: undefined,
        markFor: async (marketId, symbol) => this.deps.markFor(marketId, symbol, this.deps.now(), null),
      });
      withinLimits(pretrade, limitRefused);
      await this.refuseUnconfirmedTier(input, market, total, mark);
      await this.refuseOverOpenInterest(input.userId, market, total);
      const { bandAt, limit } = await this.openingLimit(input, market.id, mark, inForce);
      const rates = await this.openingFeeRates(input.userId);
      const hold = waiting.reduce(
        (sum, qty) =>
          sum +
          orderHoldAmount({ side: input.side, qty, limit, mark, leverage: input.leverage }) +
          orderFeeReserve({ side: input.side, qty, limit, bandHigh: bandAt.high, rates }),
        0n,
      );
      const free = (await this.deps.ledger.balance(userAvailable(input.userId, market.quote_asset))).amount;
      if (free < hold) {
        refuse(
          'trade.futures_margin_insufficient',
          `the ${waiting.length} orders together hold ${formatAmount(hold)} ${market.quote_asset} and ${formatAmount(free)} is free; nothing was placed`,
          400,
        );
      }
      if (this.deps.assertCollateralCredit) {
        await this.deps.assertCollateralCredit({ userId: input.userId, asset: market.quote_asset, additionalHold: hold });
      }
    }

    const orders: MatchedOrderView[] = [];
    for (const [n, qty] of plan.parts.entries()) {
      try {
        orders.push(await this.place(principal, { ...input, qty, clientOrderId: ids[n]! }, context));
      } catch (err) {
        const refusal = typedRefusal(err);
        if (orders.length > 0 && refusal) return { parts: plan.parts.length, orders, stopped: { child: n + 1, ...refusal } };
        throw err;
      }
    }
    return { parts: plan.parts.length, orders, stopped: null };
  }

  private async findSplitChildren(userId: string, marketId: string, base: string): Promise<{ row: OrderRow; tag: string }[]> {
    const prefix = `${base.replace(/[\\%_]/g, (c) => `\\${c}`)}:%`;
    const rows = OrderRow.array().parse(
      await this.deps.sql`
      SELECT * FROM trade.futures_orders
       WHERE user_id = ${userId} AND market_id = ${marketId} AND client_order_id LIKE ${prefix} ESCAPE '\\'
    `,
    );
    const out: { row: OrderRow; tag: string }[] = [];
    for (const row of rows) {
      const child = /^(\d+):([0-9a-f]{8})$/.exec(row.client_order_id.slice(base.length + 1));
      if (child) out.push({ row, tag: child[2]! });
    }
    return out;
  }

  async place(
    principal: Principal,
    input: PlaceMatchedOrderInput,
    context: { readonly region?: string | null } = {},
  ): Promise<MatchedOrderView> {
    if (!this.deps.enabled) {
      refuse('trade.futures_matching_disabled', 'futures orders through the matching engine are switched off on this deployment', 503);
    }
    if (principal.userId !== input.userId) refuse('auth.credential_denied', 'the order must be placed by its own account', 403);
    const origin = input.origin?.kind ?? 'user';
    if (origin !== 'user' && origin !== 'reverse')
      refuse('trade.futures_order_origin_invalid', `an order placed for its trader is not a ${origin} order`, 500);
    const clientOrderId = input.clientOrderId?.trim() ?? '';
    if (clientOrderId.length === 0 || clientOrderId.length > 64) {
      refuse('trade.client_order_id_required', 'clientOrderId is required (1–64 chars) — omit would double-lock margin on retry');
    }
    const modeCheck = checkMarginModeForFuturesOpen(input.marginMode);
    if (!modeCheck.ok) refuse(modeCheck.code ?? 'trade.margin_mode_invalid', modeCheck.reason ?? 'margin mode refused');
    const classCheck = input.reduceOnly === true ? { ok: true as const } : checkCollateralClassForMargin(input.collateralClass);
    if (!classCheck.ok) refuse(classCheck.code ?? UNSUPPORTED_COLLATERAL_CLASS, classCheck.reason ?? 'collateral class refused');
    refuseMalformedOrder(input);

    const existing = await this.findOrderByClientId(input.userId, input.symbol, clientOrderId);
    if (existing) {
      if (!sameRequest(existing, input)) {
        refuse('trade.client_order_id_conflict', 'this clientOrderId names a different order', 409);
      }
      return this.resume(existing, input.confirmTier);
    }

    const door = openOrderDoor(input, MatchedOrderError);
    if (input.reduceOnly !== true) {
      await assertEmailProved(this.deps.emailProof, input.userId);
      if (this.deps.assertOpeningAllowed) await this.deps.assertOpeningAllowed(input.userId);
    }
    if (this.deps.assertDerivativesAccess && input.reduceOnly !== true) {
      await this.deps.assertDerivativesAccess({ userId: input.userId, tier: principal.tier ?? null, region: context.region ?? null });
    }

    const market = await this.loadMarket(input.symbol);
    const band = this.deps.priceBand;
    if (band === null) {
      refuse(FUTURES_PRICE_BAND_UNSET, 'the futures price band is unset on this deployment — the owner names it; nothing is invented');
    }
    const inForce = await this.bandInForce(market.id, band);
    if (input.reduceOnly === true) {
      return this.placeReduceOnly(
        (admission, businessId, payload) => admission.admit(principal, riskPass('order.place', 'reduces'), businessId, payload),
        input,
        clientOrderId,
        market,
        inForce,
      );
    }

    if (input.leverage % LEVERAGE_STEP !== 0n) {
      refuse('trade.leverage_invalid', 'leverage has at most two decimal places');
    }
    if (this.deps.maxLeverage == null || this.deps.maxLeverage <= 0n) {
      refuse('trade.leverage_cap_unset', 'the leverage cap is unset on this deployment — refuse rather than invent one');
    }
    const leverageCheck = checkLeverage(input.leverage, this.deps.maxLeverage);
    if (!leverageCheck.ok) refuse(leverageCheck.code ?? 'trade.leverage_invalid', leverageCheck.reason ?? 'leverage refused');
    const lot = checkCloseQuantity({
      quantity: input.qty,
      size: input.qty,
      lotSize: market.lot_size == null ? null : parseAmount(market.lot_size),
    });
    if (!lot.ok) refuse(lot.code, lot.reason);

    await this.refuseOneWayFlip(input.userId, market.id, positionSideOf(input.side));

    const at = this.deps.now();
    const mark = await this.deps.markFor(market.id, market.symbol, at, input.qty);
    const { bandAt, limit } = await this.openingLimit(input, market.id, mark, inForce);

    const slot = SlotRow.array().parse(
      await this.deps.sql`
      SELECT id, leverage FROM trade.positions
       WHERE user_id = ${input.userId} AND market_id = ${market.id} AND side = ${positionSideOf(input.side)}
         AND margin_mode = 'isolated' AND status = 'open'
       LIMIT 1
    `,
    );
    if (slot[0]) {
      if (leverageOf(slot[0]) !== input.leverage) {
        refuse('trade.futures_leverage_mismatch', 'an order that grows this position must use its current leverage', 409);
      }
      await this.deps.assertPositionIdle(slot[0].id);
    }

    const rates = await this.openingFeeRates(input.userId);
    const hold =
      orderHoldAmount({ side: input.side, qty: input.qty, limit, mark, leverage: input.leverage }) +
      orderFeeReserve({ side: input.side, qty: input.qty, limit, bandHigh: bandAt.high, rates });
    const orderId = matchedOrderIdFor(input.userId, market.id, clientOrderId);

    const pretrade = await checkOpenAdmission({
      sql: this.deps.sql,
      userId: input.userId,
      marketId: market.id,
      quoteAsset: market.quote_asset,
      side: positionSideOf(input.side),
      size: input.qty,
      entryPrice: mark,
      positionMode: undefined,
      markFor: async (marketId, symbol) => this.deps.markFor(marketId, symbol, at, null),
    });
    const limits = withinLimits(pretrade, limitRefused);
    const rated = await this.refuseUnconfirmedTier(input, market, input.qty, mark);
    await this.refuseOverOpenInterest(input.userId, market, input.qty);

    if (!this.deps.lifecycleProof) refuse('trade.lifecycle_authority_unavailable', 'market lifecycle authority is not configured', 503);
    const proof = await this.deps.lifecycleProof(market.id);

    if (!this.deps.admission) refuse('authority.unavailable', 'trading admission is not configured', 503);
    await this.deps.admission.admit(principal, riskPass('order.place', { door, limits }), `futures.order:${orderId}`, {
      orderId,
      userId: input.userId,
      marketId: market.id,
      symbol: market.symbol,
      side: input.side,
      type: input.type,
      qty: formatAmount(input.qty),
      limitPrice: formatAmount(limit),
      markPrice: formatAmount(mark),
      leverage: formatAmount(input.leverage),
      holdAmount: formatAmount(hold),
      at: at.toISOString(),
    });

    const inserted = IdRow.array().parse(
      await this.deps.sql`
      INSERT INTO trade.futures_orders (
        id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
        band_low, band_high, leverage, hold_asset, status, maker_fee_bps, taker_fee_bps, origin, origin_ref, order_label
      ) VALUES (
        ${orderId}, ${input.userId}, ${market.id}, ${clientOrderId}, ${input.side}, ${input.type},
        ${formatAmount(input.qty)}, ${formatAmount(limit)}, ${formatAmount(mark)},
        ${formatAmount(bandAt.low)}, ${formatAmount(bandAt.high)}, ${formatAmount(input.leverage)},
        ${market.quote_asset}, 'pending', ${rates.makerBps}, ${rates.takerBps},
        ${input.origin?.kind ?? 'user'}, ${input.origin?.ref ?? null}, ${input.orderLabel ?? null}
      )
      -- No target: the id is a hash of (user, market, clientOrderId), so the key and the primary key name one row, and
      -- a caller that loses the insert race reaches the replay below instead of a 23505 on futures_orders_pkey (#8877).
      ON CONFLICT DO NOTHING
      RETURNING id
    `,
    );
    if (inserted.length === 0) {
      const raced = await this.findOrderByClientId(input.userId, input.symbol, clientOrderId);
      if (!raced || !sameRequest(raced, input)) refuse('trade.client_order_id_conflict', 'this clientOrderId names a different order', 409);
      return this.resume(raced, input.confirmTier);
    }

    const row = await this.loadOrder(orderId);
    return this.continueOrder(row, market, proof, { confirmTier: input.confirmTier, depthNotional: rated?.depthNotional });
  }

  private async refuseUnconfirmedTier(
    input: PlaceMatchedOrderInput,
    market: MarketRow,
    qty: Amount,
    mark: Amount,
  ): Promise<RiskTierCrossing | null> {
    if (!this.deps.riskTier) return null;
    const crossing = await this.deps.riskTier({
      userId: input.userId,
      marketId: market.id,
      symbol: market.symbol,
      side: positionSideOf(input.side),
      qty,
      mark,
    });
    const refusal = unconfirmedTierRefusal(crossing, input.confirmTier, input.leverage, this.deps.maxLeverage);
    if (refusal) refuse(refusal.code, refusal.message, refusal.status);
    return crossing;
  }

  private async refuseUnconfirmedTierOnRow(row: OrderRow, market: MarketRow, tier: TierContext): Promise<void> {
    const crossing = await this.deps.riskTier!({
      userId: row.user_id,
      marketId: market.id,
      symbol: market.symbol,
      side: positionSideOf(row.side),
      qty: parseAmount(row.qty),
      mark: parseAmount(row.mark_price),
      excludeOrderId: row.id,
      ...(tier.depthNotional !== undefined ? { depthNotional: tier.depthNotional } : {}),
    });
    const refusal = unconfirmedTierRefusal(crossing, tier.confirmTier, parseAmount(row.leverage), this.deps.maxLeverage);
    if (!refusal) return;
    await this.refusePendingOrder(row.id, refusal.code);
    refuse(refusal.code, refusal.message, refusal.status);
  }

  private async refuseOverOpenInterest(userId: string, market: MarketRow, qty: Amount): Promise<void> {
    if (!this.deps.openInterest) return;
    const room = await this.deps.openInterest({ userId, marketId: market.id, symbol: market.symbol, lotSize: lotOf(market) });
    const refusal = openInterestRefusal(room, qty, market.base_asset);
    if (refusal) refuse(refusal.code, refusal.message, refusal.status);
  }

  private async refuseOverOpenInterestOnRow(row: OrderRow, market: MarketRow): Promise<void> {
    let refusal: { code: string; message: string; status: number } | null;
    try {
      const room = await this.deps.openInterest!({
        userId: row.user_id,
        marketId: market.id,
        symbol: market.symbol,
        lotSize: lotOf(market),
        excludeOrderId: row.id,
      });
      refusal = openInterestRefusal(room, parseAmount(row.qty), market.base_asset);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code !== OI_LIMIT_UNSET) throw err;
      const { message, status } = err as { message: string; status: number };
      refusal = { code, message, status };
    }
    if (!refusal) return;
    await this.refusePendingOrder(row.id, refusal.code);
    refuse(refusal.code, refusal.message, refusal.status);
  }

  private async refuseOneWayFlip(userId: string, marketId: string, side: PositionSide): Promise<void> {
    const [mode] = ModeRow.array().parse(
      await this.deps.sql`
      SELECT mode FROM trade.account_position_modes WHERE user_id = ${userId}
    `,
    );
    if (mode?.mode === 'hedge') return;
    const opposite = oppositeSide(side);
    const [conflict] = WhatRow.array().parse(
      await this.deps.sql`
      SELECT 'position' AS what FROM trade.positions
       WHERE user_id = ${userId} AND market_id = ${marketId} AND side = ${opposite} AND status IN ('open', 'closing')
      UNION ALL
      SELECT 'order' AS what FROM trade.futures_orders
       WHERE user_id = ${userId} AND market_id = ${marketId} AND NOT reduce_only
         AND side = ${opposite === 'long' ? 'buy' : 'sell'}
         AND status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown')
      LIMIT 1
    `,
    );
    if (!conflict) return;
    refuse(
      FUTURES_ONE_WAY_FLIP_REFUSED,
      conflict.what === 'position'
        ? `this account is in one-way mode and holds a ${opposite} position here — reduce it with a reduce-only order instead of opening the other side`
        : `this account is in one-way mode and has a live ${opposite} opening order here — cancel it before opening the other side`,
      409,
    );
  }

  private async openingFeeRates(userId: string): Promise<FeeRates> {
    if (!this.deps.feeRates) {
      refuse('trade.fee_schedule_blank', 'futures trading fees are not wired on this deployment — the owner publishes them');
    }
    try {
      return await this.deps.feeRates(userId);
    } catch (err) {
      if (err instanceof FeeScheduleError) refuse(err.code, err.message);
      throw err;
    }
  }

  private async reducingFeeRates(userId: string): Promise<FeeRates> {
    if (!this.deps.feeRates) return { makerBps: 0, takerBps: 0 };
    try {
      return await this.deps.feeRates(userId);
    } catch (err) {
      if (err instanceof FeeScheduleError) return { makerBps: 0, takerBps: 0 };
      throw err;
    }
  }

  async placeOnInstruction(raw: PlaceMatchedOrderInput, instructionId: string): Promise<MatchedOrderView> {
    if (!this.deps.enabled) {
      refuse('trade.futures_matching_disabled', 'futures orders through the matching engine are switched off on this deployment', 503);
    }
    if (raw.reduceOnly !== true) refuse('trade.conditional_would_increase', 'a conditional order only ever places a reduce-only order');
    const kind = raw.origin?.kind ?? 'stop';
    if (!(CONDITIONAL_ORDER_ORIGINS as readonly string[]).includes(kind)) {
      refuse('trade.futures_order_origin_invalid', `a fired conditional order is not a ${kind} order`, 500);
    }
    const input: PlaceMatchedOrderInput = { ...raw, origin: { kind, ref: instructionId } };
    const clientOrderId = input.clientOrderId?.trim() ?? '';
    if (clientOrderId.length === 0 || clientOrderId.length > 64) {
      refuse('trade.client_order_id_required', 'clientOrderId is required (1–64 chars) — omit would double-lock margin on retry');
    }
    refuseMalformedOrder(input);
    const existing = await this.findOrderByClientId(input.userId, input.symbol, clientOrderId);
    if (existing) {
      if (!sameRequest(existing, input)) {
        refuse('trade.client_order_id_conflict', 'this clientOrderId names a different order', 409);
      }
      return this.resume(existing);
    }
    const market = await this.loadMarket(input.symbol);
    const band = this.deps.priceBand;
    if (band === null) {
      refuse(FUTURES_PRICE_BAND_UNSET, 'the futures price band is unset on this deployment — the owner names it; nothing is invented');
    }
    const inForce = await this.bandInForce(market.id, band);
    return this.placeReduceOnly(
      (admission, businessId, payload) =>
        admission.admitStanding(input.userId, instructionId, riskPass('order.place', 'reduces'), businessId, payload, 'svc-trade'),
      input,
      clientOrderId,
      market,
      inForce,
    );
  }

  private async placeReduceOnly(
    admit: (admission: TradingAdmissionPort, businessId: string, payload: Record<string, unknown>) => Promise<unknown>,
    input: PlaceMatchedOrderInput,
    clientOrderId: string,
    market: MarketRow,
    band: Amount,
  ): Promise<MatchedOrderView> {
    const target = oppositeSide(positionSideOf(input.side));
    const reduceRates = await this.reducingFeeRates(input.userId);
    const [open] = IdRow.array().parse(
      await this.deps.sql`
      SELECT id FROM trade.positions
       WHERE user_id = ${input.userId} AND market_id = ${market.id} AND side = ${target}
         AND margin_mode = 'isolated' AND status = 'open'
       LIMIT 1
    `,
    );
    if (!open) {
      refuse(FUTURES_REDUCE_ONLY_NO_POSITION, `reduce-only ${input.side} needs an open isolated ${target} position on this market`, 400);
    }
    await this.deps.assertPositionIdle(open.id);

    const at = this.deps.now();
    const mark = await this.deps.markFor(market.id, market.symbol, at, input.qty);
    const bandAt: PriceBand = priceBandAround(mark, band);
    if (!this.deps.lifecycleProof) refuse('trade.lifecycle_authority_unavailable', 'market lifecycle authority is not configured', 503);
    const proof = await this.deps.lifecycleProof(market.id);
    if (!this.deps.admission) refuse('authority.unavailable', 'trading admission is not configured', 503);
    const admission = this.deps.admission;
    const orderId = matchedOrderIdFor(input.userId, market.id, clientOrderId);

    const placed = await this.deps.sql.begin(async (tx) => {
      const [position] = PositionRowLite.array().parse(
        await tx`
        SELECT id, user_id, market_id, side, status, size, entry_price, leverage, margin_initial, margin_current,
               margin_asset, margin_adjust_request
          FROM trade.positions WHERE id = ${open.id} FOR UPDATE
      `,
      );
      if (!position || position.status !== 'open') {
        refuse(FUTURES_REDUCE_ONLY_NO_POSITION, `reduce-only ${input.side} needs an open isolated ${target} position on this market`, 400);
      }
      const [same] = IdRow.array().parse(
        await tx`
        SELECT id FROM trade.futures_orders
         WHERE user_id = ${input.userId} AND market_id = ${market.id} AND client_order_id = ${clientOrderId}
      `,
      );
      if (same) return false;
      if (position.margin_adjust_request != null) {
        refuse(
          'trade.margin_adjustment_in_progress',
          `position ${position.id} has a margin adjustment in flight — place the reduce-only order once it finishes`,
          409,
        );
      }
      const size = parseAmount(position.size);
      const { reserved, claims } = await reducingClaims(tx, position.id);
      const resting = claims.filter((c) => (LIVE_OR_UNKNOWN as readonly string[]).includes(c.status));
      const restingQty = resting.reduce((sum, c) => sum + c.left, 0n);
      if (restingQty >= size && (input.origin === undefined || input.origin.kind === 'user')) {
        const first = resting[0]!;
        refuse(
          FUTURES_ONE_CLOSING_ORDER,
          first.origin === 'liquidation'
            ? `position ${position.id} is being closed by liquidation order ${first.id}: one closing order per position`
            : `position ${position.id} already has closing order ${first.id} for its whole size: one closing order per position; cancel that one first`,
          409,
        );
      }
      if (input.qty + reserved > size) {
        refuse(
          FUTURES_REDUCE_ONLY_EXCEEDS_POSITION,
          `reduce-only qty ${formatAmount(input.qty)} is more than the position's ${formatAmount(size)} less ${formatAmount(reserved)} its other live reduce-only orders already claim`,
          400,
        );
      }
      const lot = checkCloseQuantity({
        quantity: input.qty,
        size,
        lotSize: market.lot_size == null ? null : parseAmount(market.lot_size),
      });
      if (!lot.ok) refuse(lot.code, lot.reason);

      const bankruptcy = bankruptcyPrice({
        side: position.side,
        size,
        entryPrice: parseAmount(position.entry_price),
        margin: parseAmount(position.margin_current),
      });
      let limit: Amount;
      if (input.type === 'market') {
        const pulledIn = marketReduceLimit(position.side, bandAt, bankruptcy);
        if (pulledIn === null) {
          refuse(
            FUTURES_REDUCE_BANKRUPTCY_OUTSIDE_BAND,
            `the position's bankruptcy price ${formatAmount(bankruptcy)} is beyond the price band around the mark — no price in the band keeps the loss inside the margin`,
            409,
          );
        }
        limit = pulledIn;
      } else {
        limit = input.limitPrice as Amount;
        if (!limitWithinBand(limit, bandAt)) {
          refuse('trade.futures_price_outside_band', 'the limit is outside the price band around the mark', 400);
        }
        if (!withinBankruptcy(position.side, limit, bankruptcy)) {
          refuse(
            FUTURES_REDUCE_PAST_BANKRUPTCY,
            `the limit ${formatAmount(limit)} is past the position's bankruptcy price ${formatAmount(bankruptcy)} — a reduce may not lose more than the margin`,
            400,
          );
        }
      }

      await admit(admission, `futures.order:${orderId}`, {
        orderId,
        userId: input.userId,
        marketId: market.id,
        symbol: market.symbol,
        side: input.side,
        type: input.type,
        qty: formatAmount(input.qty),
        limitPrice: formatAmount(limit),
        markPrice: formatAmount(mark),
        leverage: formatAmount(leverageOf(position)),
        holdAmount: '0',
        reduceOnly: true,
        positionId: position.id,
        bankruptcyPrice: formatAmount(bankruptcy),
        at: at.toISOString(),
      });

      const inserted = IdRow.array().parse(
        await tx`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only, position_id, bankruptcy_price,
          maker_fee_bps, taker_fee_bps, origin, origin_ref, order_label
        ) VALUES (
          ${orderId}, ${input.userId}, ${market.id}, ${clientOrderId}, ${input.side}, ${input.type},
          ${formatAmount(input.qty)}, ${formatAmount(limit)}, ${formatAmount(mark)},
          ${formatAmount(bandAt.low)}, ${formatAmount(bandAt.high)}, ${formatAmount(leverageOf(position))},
          ${position.margin_asset}, 'pending', true, ${position.id}, ${formatAmount(bankruptcy)},
          ${reduceRates.makerBps}, ${reduceRates.takerBps},
          ${input.origin?.kind ?? 'user'}, ${input.origin?.ref ?? null}, ${input.orderLabel ?? null}
        )
        ON CONFLICT (user_id, market_id, client_order_id) DO NOTHING
        RETURNING id
      `,
      );
      return inserted.length > 0;
    });
    if (!placed) {
      const raced = await this.findOrderByClientId(input.userId, input.symbol, clientOrderId);
      if (!raced || !sameRequest(raced, input)) refuse('trade.client_order_id_conflict', 'this clientOrderId names a different order', 409);
      return this.resume(raced);
    }
    return this.continueOrder(await this.loadOrder(orderId), market, proof);
  }

  private async resume(row: OrderRow, confirmTier?: number): Promise<MatchedOrderView> {
    if (row.status === 'pending' || row.status === 'held') {
      const market = await this.loadMarketById(row.market_id);
      if (!this.deps.lifecycleProof) refuse('trade.lifecycle_authority_unavailable', 'market lifecycle authority is not configured', 503);
      const proof = await this.deps.lifecycleProof(market.id);
      return this.continueOrder(row, market, proof, { confirmTier });
    }
    if (row.status === 'submitting' || row.status === 'submit_unknown') {
      refuse(
        'trade.futures_submit_unknown',
        'the engine did not answer for this order; it is not sent again, and its hold stays until it is reconciled',
        503,
      );
    }
    if (ORDER_TERMINAL.includes(row.status)) {
      await this.releaseWhenDone(row.id);
      return presentOrder(await this.loadOrder(row.id));
    }
    return presentOrder(row);
  }

  private async holdBooked(order: OrderRow): Promise<boolean> {
    if (order.reduce_only || holdOf(order) <= 0n) return false;
    return (
      (await this.deps.ledger.getTxByKey(
        callKey(
          futuresOrderHoldCall({
            orderId: order.id,
            userId: order.user_id,
            assetId: order.hold_asset,
            amount: holdOf(order),
          }),
        ),
      )) !== null
    );
  }

  private async refusePendingOrder(orderId: string, refusalCode: string): Promise<void> {
    await this.deps.sql`
      UPDATE trade.futures_orders
         SET status = 'refused', refusal_code = ${refusalCode}, engine_filled_qty = 0, updated_at = now()
       WHERE id = ${orderId} AND status = 'pending'
    `;
    await this.releaseWhenDone(orderId);
  }

  private async refuseShortOfCredit(row: OrderRow): Promise<void> {
    try {
      await this.deps.assertCollateralCredit!({ userId: row.user_id, asset: row.hold_asset });
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code === HAIRCUT_UNSET || code === HAIRCUT_CREDIT_SHORT) {
        await this.refusePendingOrder(row.id, code);
      }
      throw err;
    }
  }

  private expiredDatedAt(market: MarketRow): Date | null {
    if (market.futures_contract_style !== 'dated' || market.futures_expiry_at == null) return null;
    return this.deps.now().getTime() >= market.futures_expiry_at.getTime() ? market.futures_expiry_at : null;
  }

  private async markUnsentCancelledForExpiry(orderId: string): Promise<{ reduceOnly: boolean } | null> {
    const unsent = ReduceOnlyRow.array().parse(
      await this.deps.sql`
        UPDATE trade.futures_orders
           SET status = 'cancelled',
               engine_filled_qty = 0,
               refusal_code = COALESCE(refusal_code, ${DATED_FUTURES_EXPIRED}),
               updated_at = now()
         WHERE id = ${orderId} AND status IN ('pending', 'held')
         RETURNING reduce_only
      `,
    );
    return unsent[0] ? { reduceOnly: unsent[0].reduce_only } : null;
  }

  private async cancelUnsentForExpiry(orderId: string): Promise<boolean> {
    const unsent = await this.markUnsentCancelledForExpiry(orderId);
    if (!unsent) return false;
    if (!unsent.reduceOnly) await this.releaseWhenDone(orderId);
    return true;
  }

  private async continueOrder(
    row: OrderRow,
    market: MarketRow,
    proof: LifecycleAdmissionProof,
    tier: TierContext = {},
  ): Promise<MatchedOrderView> {
    const expiredBeforeHold = row.liquidation_rung_id == null ? this.expiredDatedAt(market) : null;
    if (expiredBeforeHold) {
      await this.cancelUnsentForExpiry(row.id);
      refuse(
        DATED_FUTURES_EXPIRED,
        `${market.symbol} dated futures expiry ${expiredBeforeHold.toISOString()} has passed — order cancelled`,
        403,
      );
    }
    if (row.status === 'pending' && row.reduce_only) {
      await this.deps.sql`
        UPDATE trade.futures_orders SET status = 'held', updated_at = now() WHERE id = ${row.id} AND status = 'pending'
      `;
    } else if (row.status === 'pending') {
      if (this.deps.riskTier) await this.refuseUnconfirmedTierOnRow(row, market, tier);
      if (this.deps.openInterest) await this.refuseOverOpenInterestOnRow(row, market);
      if (this.deps.assertCollateralCredit) await this.refuseShortOfCredit(row);
      try {
        await this.deps.ledger.postRecipe(
          futuresOrderHoldCall({
            orderId: row.id,
            userId: row.user_id,
            assetId: row.hold_asset,
            amount: holdOf(row),
          }),
        );
      } catch (err) {
        if (refusedWith(err, ['ledger.insufficient_funds'])) {
          await this.refusePendingOrder(row.id, 'trade.futures_margin_insufficient');
          refuse(
            'trade.futures_margin_insufficient',
            'available balance does not cover the initial margin and the adverse distance for this order',
            400,
          );
        }
        try {
          await this.releaseWhenDone(row.id);
        } catch {
          throw err;
        }
        throw err;
      }
      const held = IdRow.array().parse(
        await this.deps.sql`
          UPDATE trade.futures_orders SET status = 'held', updated_at = now()
           WHERE id = ${row.id} AND status = 'pending'
           RETURNING id
        `,
      );
      if (held.length === 0) {
        await this.releaseWhenDone(row.id);
        return presentOrder(await this.loadOrder(row.id));
      }
    }

    const current = await this.loadOrder(row.id);
    if (current.status !== 'held') return presentOrder(current);
    const expiredBeforeSubmit = current.liquidation_rung_id == null ? this.expiredDatedAt(market) : null;
    if (expiredBeforeSubmit) {
      await this.cancelUnsentForExpiry(current.id);
      refuse(
        DATED_FUTURES_EXPIRED,
        `${market.symbol} dated futures expiry ${expiredBeforeSubmit.toISOString()} has passed — order cancelled`,
        403,
      );
    }
    const claimed = IdRow.array().parse(
      await this.deps.sql`
      UPDATE trade.futures_orders SET status = 'submitting', updated_at = now()
       WHERE id = ${current.id} AND status = 'held'
       RETURNING id
    `,
    );
    if (claimed.length === 0) return presentOrder(await this.loadOrder(current.id));
    const expiredAfterClaim = current.liquidation_rung_id == null ? this.expiredDatedAt(market) : null;
    if (expiredAfterClaim) {
      await this.deps.sql`
        UPDATE trade.futures_orders
           SET status = 'cancelled',
               engine_filled_qty = 0,
               refusal_code = COALESCE(refusal_code, ${DATED_FUTURES_EXPIRED}),
               updated_at = now()
         WHERE id = ${current.id} AND status = 'submitting'
      `;
      if (!current.reduce_only) await this.releaseWhenDone(current.id);
      refuse(
        DATED_FUTURES_EXPIRED,
        `${market.symbol} dated futures expiry ${expiredAfterClaim.toISOString()} has passed — order cancelled`,
        403,
      );
    }

    if (!this.deps.matching) refuse('trade.futures_matching_unconfigured', 'the matching engine is not configured', 503);
    const request: EngineSubmitRequest = {
      orderId: current.id,
      accountId: current.user_id,
      type: 'limit',
      side: current.side === 'buy' ? 'buy' : 'sell',
      qty: formatAmount(parseAmount(current.qty)),
      price: formatAmount(parseAmount(current.limit_price)),
      tif: current.order_type === 'market' ? 'IOC' : 'GTC',
      collar: true,
      min: formatAmount(parseAmount(current.band_low)),
      max: formatAmount(parseAmount(current.band_high)),
      reduceOnly: false,
      lifecycleProof: proof,
    };

    let result: EngineSubmitResult;
    try {
      result = await this.deps.matching.submit(market.id, request);
    } catch {
      await this.deps.sql`
        UPDATE trade.futures_orders SET status = 'submit_unknown', updated_at = now()
         WHERE id = ${current.id} AND status = 'submitting'
      `;
      refuse(
        'trade.futures_submit_unknown',
        'the engine did not answer for this order; it is not sent again, and its hold stays until it is reconciled',
        503,
      );
    }

    if (!result.accepted || result.rejected) {
      await this.deps.sql`
        UPDATE trade.futures_orders
           SET status = 'rejected', refusal_code = ${result.rejected?.code ?? 'trade.futures_engine_refused'},
               engine_filled_qty = 0, updated_at = now()
         WHERE id = ${current.id} AND status = 'submitting'
      `;
      await this.releaseWhenDone(current.id);
      return presentOrder(await this.loadOrder(current.id));
    }

    for (const fill of result.fills) {
      await this.settleFillOrWait({
        marketId: market.id,
        makerOrderId: fill.makerOrderId,
        takerOrderId: fill.takerOrderId,
        price: fill.price,
        qty: fill.qty,
        sequence: fill.sequence,
      });
    }

    const afterFills = await this.loadOrder(current.id);
    if (parseAmount(afterFills.filled_qty) !== parseAmount(afterFills.qty)) {
      if (result.resting) {
        await this.deps.sql`
          UPDATE trade.futures_orders SET status = 'open', updated_at = now()
           WHERE id = ${current.id} AND status IN ('submitting', 'open')
        `;
      } else {
        const printed = result.fills
          .filter((f) => f.takerOrderId === current.id || f.makerOrderId === current.id)
          .reduce((sum, f) => sum + parseAmount(f.qty), 0n);
        const left = result.cancellations.find((c) => c.orderId === current.id);
        if (!left && printed === parseAmount(current.qty)) {
          await this.deps.sql`
            UPDATE trade.futures_orders
               SET status = 'open', engine_filled_qty = COALESCE(engine_filled_qty, qty), updated_at = now()
             WHERE id = ${current.id} AND status IN ('submitting', 'open')
          `;
        } else {
          await this.markLeftBook(current.id, left ? parseAmount(left.remainingQty) : parseAmount(current.qty) - printed);
        }
      }
    }
    await this.releaseWhenDone(current.id);
    return presentOrder(await this.loadOrder(current.id));
  }

  async settleFill(fill: {
    marketId: string;
    makerOrderId: string;
    takerOrderId: string;
    price: string;
    qty: string;
    sequence: number;
  }): Promise<void> {
    const price = parseAmount(fill.price);
    const qty = parseAmount(fill.qty);
    if (!Number.isSafeInteger(fill.sequence) || fill.sequence < 0) {
      refuse('trade.futures_fill_sequence_invalid', 'a fill needs a non-negative integer engine sequence', 500);
    }
    await this.assertFillSettles(fill, price, qty);
    await this.applyFill({ marketId: fill.marketId, orderId: fill.takerOrderId, sequence: fill.sequence, price, qty, role: 'taker' });
    await this.applyFill({ marketId: fill.marketId, orderId: fill.makerOrderId, sequence: fill.sequence, price, qty, role: 'maker' });
  }

  async settleFillOrWait(fill: MatchedFillEvent): Promise<'settled' | 'waiting'> {
    try {
      await this.settleFill(fill);
      return 'settled';
    } catch (err) {
      if (!fillMustWait(err)) throw err;
      await this.deps.sql`
        INSERT INTO trade.futures_fill_waits (market_id, engine_sequence, maker_order_id, taker_order_id, price, qty, reason)
        VALUES (${fill.marketId}, ${fill.sequence}, ${fill.makerOrderId}, ${fill.takerOrderId},
                ${formatAmount(parseAmount(fill.price))}, ${formatAmount(parseAmount(fill.qty))}, ${err.code})
        ON CONFLICT (market_id, engine_sequence, maker_order_id, taker_order_id) DO UPDATE
           SET attempts = trade.futures_fill_waits.attempts + 1, reason = EXCLUDED.reason, retried_at = now()
         WHERE trade.futures_fill_waits.settled_at IS NULL
      `;
      return 'waiting';
    }
  }

  async retryWaitingFills(limit: number): Promise<{ settled: number; waiting: number; failed: { sequence: number; message: string }[] }> {
    const rows = WaitRow.array().parse(
      await this.deps.sql`
      SELECT market_id, engine_sequence::text, maker_order_id, taker_order_id, price::text, qty::text
        FROM trade.futures_fill_waits
       WHERE settled_at IS NULL
       ORDER BY retried_at NULLS FIRST, created_at, engine_sequence
       LIMIT ${limit}
    `,
    );
    return this.retryWaitRows(rows);
  }

  private async retryWaitingFillsOf(orderId: string) {
    const rows = WaitRow.array().parse(
      await this.deps.sql`
      SELECT market_id, engine_sequence::text, maker_order_id, taker_order_id, price::text, qty::text
        FROM trade.futures_fill_waits
       WHERE settled_at IS NULL AND (maker_order_id = ${orderId} OR taker_order_id = ${orderId})
       ORDER BY engine_sequence
    `,
    );
    return this.retryWaitRows(rows);
  }

  private async retryWaitRows(
    rows: readonly WaitRow[],
  ): Promise<{ settled: number; waiting: number; failed: { sequence: number; message: string }[] }> {
    let settled = 0;
    let waiting = 0;
    const failed: { sequence: number; message: string }[] = [];
    for (const row of rows) {
      const where = this.deps.sql`
        market_id = ${row.market_id} AND engine_sequence = ${row.engine_sequence}
        AND maker_order_id = ${row.maker_order_id} AND taker_order_id = ${row.taker_order_id}
      `;
      try {
        await this.settleFill({
          marketId: row.market_id,
          makerOrderId: row.maker_order_id,
          takerOrderId: row.taker_order_id,
          price: formatAmount(parseAmount(row.price)),
          qty: formatAmount(parseAmount(row.qty)),
          sequence: Number(row.engine_sequence),
        });
        await this.deps.sql`UPDATE trade.futures_fill_waits SET settled_at = now(), retried_at = now() WHERE ${where}`;
        settled += 1;
      } catch (err) {
        const reason = err instanceof MatchedOrderError ? err.code : 'trade.futures_fill_retry_failed';
        await this.deps.sql`
          UPDATE trade.futures_fill_waits SET attempts = attempts + 1, reason = ${reason}, retried_at = now() WHERE ${where}
        `;
        if (fillMustWait(err)) waiting += 1;
        else failed.push({ sequence: Number(row.engine_sequence), message: err instanceof Error ? err.message : String(err) });
      }
    }
    return { settled, waiting, failed };
  }

  private async assertFillSettles(
    fill: { marketId: string; makerOrderId: string; takerOrderId: string; sequence: number },
    price: Amount,
    qty: Amount,
  ): Promise<void> {
    for (const orderId of [fill.takerOrderId, fill.makerOrderId]) {
      const order = await this.loadOrder(orderId);
      const [prior] = OneRow.array().parse(
        await this.deps.sql`
        SELECT 1 AS n FROM trade.futures_order_fills WHERE order_id = ${orderId} AND engine_sequence = ${fill.sequence}
      `,
      );
      if (prior) continue;
      if (order.market_id !== fill.marketId) refuse('trade.futures_market_mismatch', 'a fill names an order on another market', 500);
      if (!fillWithinLimit(order.side, price, parseAmount(order.limit_price))) {
        refuse('trade.futures_fill_outside_limit', `fill ${fill.sequence} prices outside order ${order.id}'s limit`, 500);
      }
      assertFillFits(order, fill.sequence, qty);
      if (order.reduce_only) {
        const [position] = PositionSizeRow.array().parse(
          await this.deps.sql`
          SELECT id, status, size FROM trade.positions WHERE id = ${order.position_id}
        `,
        );
        assertReduceFillFits(order, position, fill.sequence, qty);
        await refuseIfPositionBusy(this.deps.sql, position.id, order.liquidation_rung_id);
        await refuseIfPositionHasPendingFill(this.deps.sql, position.id, 'any');
        continue;
      }
      const [open] = IdRow.array().parse(
        await this.deps.sql`
        SELECT id FROM trade.positions
         WHERE user_id = ${order.user_id} AND market_id = ${order.market_id} AND side = ${positionSideOf(order.side)}
           AND margin_mode = 'isolated' AND status = 'open'
         LIMIT 1
      `,
      );
      if (open) {
        await refuseIfPositionBusy(this.deps.sql, open.id);
        await refuseIfPositionHasPendingFill(this.deps.sql, open.id, 'reduce');
      }
    }
  }

  private async applyFill(input: FillShare): Promise<void> {
    const [kind] = ReduceOnlyRow.array().parse(
      await this.deps.sql`
      SELECT reduce_only FROM trade.futures_orders WHERE id = ${input.orderId}
    `,
    );
    if (kind?.reduce_only) {
      await this.applyReduceFill(input);
      return;
    }
    const intent = await this.deps.sql.begin(async (tx) => this.recordIntent(tx, input));
    if (intent.state === 'applied') {
      await this.releaseWhenDone(input.orderId);
      return;
    }

    if (intent.amount > 0n) {
      await this.deps.ledger.postRecipe(
        futuresOrderApplyCall({
          orderId: intent.order.id,
          userId: intent.order.user_id,
          assetId: intent.order.hold_asset,
          positionId: intent.position_id,
          fillId: intent.fill_key,
          amount: intent.amount,
          ...(intent.fee > 0n ? { fee: intent.fee } : {}),
        }),
      );
    }

    const positionId = await this.deps.sql.begin(async (tx) => this.applyIntent(tx, intent));
    await this.cancelReduceOrdersPastBound(positionId);
    if (this.deps.publishPosition) {
      try {
        await this.deps.publishPosition(positionId);
      } catch {}
    }
    await this.releaseWhenDone(input.orderId);
  }

  private async recordIntent(
    tx: TransactionSql,
    input: FillShare,
  ): Promise<{
    fill_key: string;
    position_id: string;
    user_id: string;
    amount: Amount;
    fee: Amount;
    state: 'pending' | 'applied';
    order: OrderRow;
  }> {
    const [order] = OrderRow.array().parse(await tx`SELECT * FROM trade.futures_orders WHERE id = ${input.orderId} FOR UPDATE`);
    if (!order) refuse('trade.futures_order_not_found', `futures order ${input.orderId} is not known`, 404);
    if (order.market_id !== input.marketId) {
      refuse('trade.futures_market_mismatch', 'a fill names an order on another market', 500);
    }

    const [prior] = FillRow.array().parse(
      await tx`
      SELECT * FROM trade.futures_order_fills WHERE order_id = ${order.id} AND engine_sequence = ${input.sequence}
    `,
    );
    if (prior) {
      return {
        fill_key: prior.fill_key,
        position_id: prior.position_id,
        user_id: order.user_id,
        amount: parseAmount(prior.amount),
        fee: parseAmount(prior.fee),
        state: prior.state,
        order,
      };
    }

    assertFillFits(order, input.sequence, input.qty);
    const [pendingOnOrder] = OneRow.array().parse(
      await tx`
      SELECT 1 AS n FROM trade.futures_order_fills WHERE order_id = ${order.id} AND state = 'pending' LIMIT 1
    `,
    );
    if (pendingOnOrder) {
      refuse('trade.futures_fill_in_progress', 'an earlier fill of this order is still being recorded — retry in a moment', 409);
    }

    const side = order.side;
    const qty = input.qty;
    const price = input.price;
    const mark = parseAmount(order.mark_price);
    const leverage = parseAmount(order.leverage);
    const limit = parseAmount(order.limit_price);
    if (!fillWithinLimit(side, price, limit)) {
      refuse('trade.futures_fill_outside_limit', `fill ${input.sequence} prices outside order ${order.id}'s limit`, 500);
    }

    const filledBefore = parseAmount(order.filled_qty);

    const [open] = IdRow.array().parse(
      await tx`
      SELECT id FROM trade.positions
       WHERE user_id = ${order.user_id} AND market_id = ${order.market_id} AND side = ${positionSideOf(side)}
         AND margin_mode = 'isolated' AND status = 'open'
       LIMIT 1
       FOR UPDATE
    `,
    );
    let positionId: string;
    if (open) {
      await refuseIfPositionBusy(tx, open.id);
      await refuseIfPositionHasPendingFill(tx, open.id, 'reduce');
      positionId = open.id;
    } else {
      const [count] = IntRow.array().parse(
        await tx`
        SELECT count(*)::int AS n FROM trade.positions
         WHERE user_id = ${order.user_id} AND market_id = ${order.market_id} AND side = ${positionSideOf(side)}
           AND margin_mode = 'isolated'
      `,
      );
      positionId = matchedSlotPositionIdFor(order.user_id, order.market_id, positionSideOf(side), count?.n ?? 0);
    }

    const step = fillMargin({ filled: filledBefore, adverseNum: BigInt(order.adverse_num) }, { side, qty, price, mark, leverage });
    const feeCharged = parseAmount(order.fee_charged);
    const fee = fillFee({ qty, price, role: input.role, rates: ratesOf(order) });
    const split = feeSplit(fee, step.amount > 0n ? feeReserveOf(order) - feeCharged : 0n);
    assertWithinHold(order, step.need, feeCharged + split.charged, parseAmount(order.released_amount));
    const fillKey = `${input.marketId}:${input.sequence}:${positionId}`;
    await tx`
      INSERT INTO trade.futures_order_fills (
        fill_key, order_id, market_id, engine_sequence, position_id, qty, price, amount,
        new_filled, new_adverse, new_applied, state, fee, fee_waived, fee_role
      ) VALUES (
        ${fillKey}, ${order.id}, ${order.market_id}, ${input.sequence}, ${positionId},
        ${formatAmount(qty)}, ${formatAmount(price)}, ${formatAmount(step.amount)},
        ${formatAmount(step.filled)}, ${step.adverseNum.toString()}, ${formatAmount(step.need)}, 'pending',
        ${formatAmount(split.charged)}, ${formatAmount(split.waived)}, ${input.role}
      )
    `;
    return {
      fill_key: fillKey,
      position_id: positionId,
      user_id: order.user_id,
      amount: step.amount,
      fee: split.charged,
      state: 'pending',
      order,
    };
  }

  private async applyIntent(
    tx: TransactionSql,
    intent: { fill_key: string; position_id: string; user_id: string; amount: Amount; order: OrderRow },
  ): Promise<string> {
    const [fill] = FillRow.array().parse(await tx`SELECT * FROM trade.futures_order_fills WHERE fill_key = ${intent.fill_key} FOR UPDATE`);
    if (!fill) refuse('trade.futures_fill_missing', `fill ${intent.fill_key} has no intent`, 500);
    if (fill.state === 'applied') return fill.position_id;

    const [order] = OrderRow.array().parse(await tx`SELECT * FROM trade.futures_orders WHERE id = ${fill.order_id} FOR UPDATE`);
    if (!order) refuse('trade.futures_order_not_found', `futures order ${fill.order_id} is not known`, 404);

    const qty = parseAmount(fill.qty);
    const price = parseAmount(fill.price);
    const amount = parseAmount(fill.amount);
    const side = order.side;
    const [row] = PositionMarginRow.array().parse(
      await tx`
      SELECT id, size, entry_price, margin_initial, margin_current, status
        FROM trade.positions WHERE id = ${fill.position_id} FOR UPDATE
    `,
    );
    if (row) {
      if (row.status !== 'open') {
        refuse(
          'trade.futures_position_not_open',
          `position ${fill.position_id} is ${row.status} while a fill is being recorded — this needs an operator`,
          500,
        );
      }
      const size = parseAmount(row.size);
      const newSize = size + qty;
      const entry = weightedEntry({ size, entryPrice: parseAmount(row.entry_price) }, { qty, price });
      await tx`
        UPDATE trade.positions
           SET size = ${formatAmount(newSize)},
               entry_price = ${formatAmount(entry)},
               margin_initial = ${formatAmount(parseAmount(row.margin_initial) + amount)},
               margin_current = ${formatAmount(parseAmount(row.margin_current) + amount)},
               updated_at = now()
         WHERE id = ${row.id}
      `;
    } else {
      await tx`
        INSERT INTO trade.positions (
          id, user_id, market_id, side, status, margin_mode,
          size, entry_price, leverage, margin_initial, margin_current, margin_asset, funding_paid,
          accepted_mark, accepted_mark_at, client_open_id
        ) VALUES (
          ${fill.position_id}, ${order.user_id}, ${order.market_id}, ${positionSideOf(side)}, 'open', 'isolated',
          ${formatAmount(qty)}, ${formatAmount(price)}, ${formatAmount(parseAmount(order.leverage))},
          ${formatAmount(amount)}, ${formatAmount(amount)}, ${order.hold_asset}, '0',
          ${order.mark_price}, ${new Date()}, NULL
        )
      `;
    }

    const filledNow = parseAmount(fill.new_filled);
    const orderStatus = filledNow === parseAmount(order.qty) ? 'filled' : 'open';
    await tx`
      UPDATE trade.futures_orders
         SET filled_qty = ${fill.new_filled},
             adverse_num = ${fill.new_adverse},
             applied_amount = ${fill.new_applied},
             fee_charged = fee_charged + ${fill.fee}::numeric,
             status = CASE WHEN status IN ('held', 'submitting', 'open', 'filled', 'submit_unknown') THEN ${orderStatus} ELSE status END,
             updated_at = now()
       WHERE id = ${order.id}
    `;
    await tx`
      UPDATE trade.futures_order_fills SET state = 'applied', applied_at = now()
       WHERE fill_key = ${intent.fill_key} AND state = 'pending'
    `;
    return fill.position_id;
  }

  private async applyReduceFill(input: FillShare): Promise<void> {
    const fill = await this.deps.sql.begin(async (tx) => this.recordReduceIntent(tx, input));
    if (fill.state === 'applied') return;
    const [order] = OrderRow.array().parse(await this.deps.sql`SELECT * FROM trade.futures_orders WHERE id = ${fill.order_id}`);
    if (!order) refuse('trade.futures_order_not_found', `futures order ${fill.order_id} is not known`, 404);

    const profit = parseAmount(fill.profit ?? '0');
    if (profit > 0n) {
      await payOrOweProfit({
        tx: this.deps.sql,
        ledger: this.deps.ledger,
        profitId: reduceFillProfitId(fill.fill_key),
        positionId: fill.position_id,
        userId: order.user_id,
        assetId: order.hold_asset,
        amount: profit,
      });
    }
    const legs = reduceFillCalls({
      fillKey: fill.fill_key,
      positionId: fill.position_id,
      userId: order.user_id,
      assetId: order.hold_asset,
      plan: {
        fromMargin: parseAmount(fill.loss_from_margin ?? '0'),
        fromInsurance: parseAmount(fill.loss_from_insurance ?? '0'),
        release: parseAmount(fill.margin_release ?? '0'),
      },
      fee: parseAmount(fill.fee),
    });
    if (legs.loss) await this.deps.ledger.postRecipe(legs.loss);
    if (legs.release) await this.deps.ledger.postRecipe(legs.release);

    await this.deps.sql.begin(async (tx) => this.applyReduceIntent(tx, fill.fill_key));
    if (this.deps.publishPosition) {
      try {
        await this.deps.publishPosition(fill.position_id);
      } catch {}
    }
  }

  private async recordReduceIntent(tx: TransactionSql, input: FillShare): Promise<FillRow> {
    const [order] = OrderRow.array().parse(await tx`SELECT * FROM trade.futures_orders WHERE id = ${input.orderId} FOR UPDATE`);
    if (!order) refuse('trade.futures_order_not_found', `futures order ${input.orderId} is not known`, 404);
    if (order.market_id !== input.marketId) refuse('trade.futures_market_mismatch', 'a fill names an order on another market', 500);

    const [prior] = FillRow.array().parse(
      await tx`
      SELECT * FROM trade.futures_order_fills WHERE order_id = ${order.id} AND engine_sequence = ${input.sequence}
    `,
    );
    if (prior) return prior;

    assertFillFits(order, input.sequence, input.qty);
    const [pendingOnOrder] = OneRow.array().parse(
      await tx`
      SELECT 1 AS n FROM trade.futures_order_fills WHERE order_id = ${order.id} AND state = 'pending' LIMIT 1
    `,
    );
    if (pendingOnOrder) {
      refuse('trade.futures_fill_in_progress', 'an earlier fill of this order is still being recorded — retry in a moment', 409);
    }
    if (!fillWithinLimit(order.side, input.price, parseAmount(order.limit_price))) {
      refuse('trade.futures_fill_outside_limit', `fill ${input.sequence} prices outside order ${order.id}'s limit`, 500);
    }

    const [position] = PositionRowLite.array().parse(
      await tx`
      SELECT id, user_id, market_id, side, status, size, entry_price, leverage, margin_initial, margin_current,
             margin_asset, margin_adjust_request
        FROM trade.positions WHERE id = ${order.position_id} FOR UPDATE
    `,
    );
    assertReduceFillFits(order, position, input.sequence, input.qty);
    await refuseIfPositionBusy(tx, position.id, order.liquidation_rung_id);
    await refuseIfPositionHasPendingFill(tx, position.id, 'any');

    const [earlier] = CountTextRow.array().parse(
      await tx`
      SELECT count(*)::text AS n FROM trade.futures_order_fills
       WHERE position_id = ${position.id} AND kind = 'reduce' AND state = 'applied'
    `,
    );
    const figures = {
      side: (position as PositionRowLite).side,
      size: parseAmount(position.size),
      entryPrice: parseAmount((position as PositionRowLite).entry_price),
      margin: parseAmount((position as PositionRowLite).margin_current),
      marginInitial: parseAmount((position as PositionRowLite).margin_initial),
      qty: input.qty,
      price: input.price,
      roundingAllowance: BigInt(earlier?.n ?? '0'),
    };
    const plan =
      order.liquidation_rung_id != null
        ? planLiquidationFill({ ...figures, prior: await liquidationFillsSoFar(tx, order.id) })
        : planReduceFill(figures);
    if (plan.fromInsurance > 0n) {
      const insurance = await checkInsuranceBound({
        assetId: order.hold_asset,
        fromInsurance: plan.fromInsurance,
        balance: (ref) => this.deps.ledger.balance(ref),
      });
      if (!insurance.ok) {
        refuse(INSURANCE_UNDERFUNDED, `reduce fill ${input.sequence} on position ${position.id} — ${insurance.reason}`, 409);
      }
    }

    const fee =
      order.liquidation_rung_id != null ? 0n : fillFee({ qty: input.qty, price: input.price, role: input.role, rates: ratesOf(order) });
    const split = feeSplit(fee, plan.release);
    const fillKey = `${input.marketId}:${input.sequence}:${position.id}`;
    const filledNow = parseAmount(order.filled_qty) + input.qty;
    const [inserted] = FillRow.array().parse(
      await tx`
      INSERT INTO trade.futures_order_fills (
        fill_key, order_id, market_id, engine_sequence, position_id, qty, price, amount,
        new_filled, new_adverse, new_applied, state, kind,
        realized_pnl, loss_from_margin, loss_from_insurance, loss_unbooked, profit, margin_release,
        pot_out, initial_out, closes_position, liquidation_rung_id, fee, fee_waived, fee_role
      ) VALUES (
        ${fillKey}, ${order.id}, ${order.market_id}, ${input.sequence}, ${position.id},
        ${formatAmount(input.qty)}, ${formatAmount(input.price)}, '0',
        ${formatAmount(filledNow)}, ${order.adverse_num}, ${order.applied_amount}, 'pending', 'reduce',
        ${formatAmount(plan.realizedPnl)}, ${formatAmount(plan.fromMargin)}, ${formatAmount(plan.fromInsurance)},
        ${formatAmount(plan.unbooked)}, ${formatAmount(plan.profit)}, ${formatAmount(plan.release - split.charged)},
        ${formatAmount(plan.potOut)}, ${formatAmount(plan.initialOut)}, ${plan.closes}, ${order.liquidation_rung_id},
        ${formatAmount(split.charged)}, ${formatAmount(split.waived)}, ${input.role}
      )
      RETURNING *
    `,
    );
    if (plan.profit > 0n) {
      await tx`
        INSERT INTO trade.futures_payouts
          (profit_id, position_id, user_id, asset_id, amount, state, refusal_code, attempts, last_attempt_at)
        VALUES (
          ${reduceFillProfitId(fillKey)}, ${position.id}, ${order.user_id}, ${order.hold_asset}, ${formatAmount(plan.profit)},
          'pending', ${CLEARING_POT_SHORT}, 0, NULL
        )
        ON CONFLICT (profit_id) DO NOTHING
      `;
    }
    return inserted!;
  }

  private async applyReduceIntent(tx: TransactionSql, fillKey: string): Promise<void> {
    const [fill] = FillRow.array().parse(await tx`SELECT * FROM trade.futures_order_fills WHERE fill_key = ${fillKey} FOR UPDATE`);
    if (!fill) refuse('trade.futures_fill_missing', `fill ${fillKey} has no intent`, 500);
    if (fill.state === 'applied') return;
    const [order] = OrderRow.array().parse(await tx`SELECT * FROM trade.futures_orders WHERE id = ${fill.order_id} FOR UPDATE`);
    if (!order) refuse('trade.futures_order_not_found', `futures order ${fill.order_id} is not known`, 404);

    const qty = formatAmount(parseAmount(fill.qty));
    const moved = fill.closes_position
      ? await tx`
          UPDATE trade.positions
             SET status = ${order.liquidation_rung_id != null ? 'liquidated' : 'closed'}, closed_at = now(), updated_at = now()
           WHERE id = ${fill.position_id} AND status = 'open' AND size = ${qty}::numeric
             AND margin_current = ${fill.pot_out}::numeric
        `
      : await tx`
          UPDATE trade.positions
             SET size = size - ${qty}::numeric,
                 margin_current = margin_current - ${fill.pot_out}::numeric,
                 margin_initial = margin_initial - ${fill.initial_out}::numeric,
                 updated_at = now()
           WHERE id = ${fill.position_id} AND status = 'open' AND size > ${qty}::numeric
             AND margin_current >= ${fill.pot_out}::numeric AND margin_initial >= ${fill.initial_out}::numeric
        `;
    if (moved.count !== 1) {
      refuse(
        FUTURES_REDUCE_FILL_UNMATCHED,
        `reduce fill ${fillKey} posted but position ${fill.position_id} no longer matches its intent — this needs an operator`,
        500,
      );
    }
    if (fill.closes_position && order.liquidation_rung_id != null) {
      const [rung] = LiquidationIdRow.array().parse(
        await tx`
        UPDATE trade.liquidation_rungs SET state = 'applied', updated_at = now()
         WHERE rung_id = ${order.liquidation_rung_id} AND kind = 'matched' AND state IN ('planned', 'posted')
        RETURNING liquidation_id
      `,
      );
      if (rung) {
        await tx`
          INSERT INTO trade.liquidation_attempts (liquidation_id) VALUES (${rung.liquidation_id})
          ON CONFLICT (liquidation_id) DO NOTHING
        `;
      }
    }
    const filledNow = parseAmount(fill.new_filled);
    const orderStatus = filledNow === parseAmount(order.qty) ? 'filled' : 'open';
    await tx`
      UPDATE trade.futures_orders
         SET filled_qty = ${fill.new_filled},
             status = CASE WHEN status IN ('held', 'submitting', 'open', 'filled', 'submit_unknown') THEN ${orderStatus} ELSE status END,
             updated_at = now()
       WHERE id = ${order.id}
    `;
    await tx`
      UPDATE trade.futures_order_fills SET state = 'applied', applied_at = now()
       WHERE fill_key = ${fillKey} AND state = 'pending'
    `;
  }

  private async cancelReduceOrdersPastBound(positionId: string): Promise<string[]> {
    const matching = this.deps.matching;
    if (!matching) return [];
    const resting = OrderRow.array().parse(
      await this.deps.sql`
      SELECT * FROM trade.futures_orders
       WHERE position_id = ${positionId} AND reduce_only AND status = 'open'
       ORDER BY created_at, id
    `,
    );
    if (resting.length === 0) return [];
    const [position] = PositionRowLite.array().parse(
      await this.deps.sql`
      SELECT id, user_id, market_id, side, status, size, entry_price, leverage, margin_initial, margin_current,
             margin_asset, margin_adjust_request
        FROM trade.positions WHERE id = ${positionId}
    `,
    );
    const out: { order: OrderRow; code: string }[] = [];
    if (!position || position.status !== 'open') {
      for (const order of resting) out.push({ order, code: FUTURES_REDUCE_ONLY_NO_POSITION });
    } else {
      const size = parseAmount(position.size);
      const bound = bankruptcyPrice({
        side: position.side,
        size,
        entryPrice: parseAmount(position.entry_price),
        margin: parseAmount(position.margin_current),
      });
      let claimed = 0n;
      for (const order of resting) {
        const left = parseAmount(order.qty) - parseAmount(order.filled_qty);
        if (!withinBankruptcy(position.side, parseAmount(order.limit_price), bound)) {
          out.push({ order, code: FUTURES_REDUCE_PAST_BANKRUPTCY });
        } else if (claimed + left > size) {
          out.push({ order, code: FUTURES_REDUCE_ONLY_EXCEEDS_POSITION });
        } else {
          claimed += left;
        }
      }
    }
    const cancelled: string[] = [];
    for (const { order, code } of out) {
      const result = await matching.cancel(order.market_id, order.id);
      if (!result.cancelled) continue;
      await this.deps.sql`
        UPDATE trade.futures_orders SET refusal_code = ${code}, updated_at = now()
         WHERE id = ${order.id} AND refusal_code IS NULL
      `;
      await this.markLeftBook(order.id, result.cancellation ? parseAmount(result.cancellation.remainingQty) : null);
      cancelled.push(order.id);
    }
    return cancelled;
  }

  get liquidationPort(): MatchedLiquidationPort {
    return {
      enabled: this.deps.enabled,
      readiness: () => this.liquidationReadiness(),
      trancheFor: (input) => this.liquidationTranche(input),
      driveBook: (input) => this.driveLiquidationBook(input),
      increasingOrders: this.increasingOrderBook,
      expiredOrders: {
        cancelForMarket: (marketId) => this.cancelExpiredMarketOrders(marketId),
      },
      openSize: async (positionId) => {
        const [row] = StatusSizeRow.array().parse(
          await this.deps.sql`
          SELECT status, size FROM trade.positions WHERE id = ${positionId}
        `,
        );
        return row && row.status === 'open' ? parseAmount(row.size) : null;
      },
    };
  }

  private liquidationReadiness(): string | null {
    if (this.deps.priceBand === null) return FUTURES_PRICE_BAND_UNSET;
    if (!this.deps.matching) return 'trade.futures_matching_unconfigured';
    if (!this.deps.lifecycleProof) return 'trade.lifecycle_authority_unavailable';
    return null;
  }

  private async liquidationTranche(input: { marketId: string; positionSize: Amount; sizeClosed: Amount }): Promise<Amount> {
    const [market] = LotSizeRow.array().parse(
      await this.deps.sql`
      SELECT lot_size FROM trade.markets WHERE id = ${input.marketId}
    `,
    );
    const lot = market?.lot_size == null ? 0n : parseAmount(market.lot_size);
    let size = input.sizeClosed;
    if (lot > 0n && size % lot !== 0n) size = (size / lot + 1n) * lot;
    return size > input.positionSize ? input.positionSize : size;
  }

  private async driveLiquidationBook(input: LiquidationBookInput): Promise<LiquidationBookResult> {
    const [position] = PositionRowLite.array().parse(
      await this.deps.sql`
      SELECT id, user_id, market_id, side, status, size, entry_price, leverage, margin_initial, margin_current,
             margin_asset, margin_adjust_request
        FROM trade.positions WHERE id = ${input.positionId}
    `,
    );
    if (!position) refuse('trade.futures_position_not_found', `position ${input.positionId} is not known`, 404);
    const clientOrderId = liquidationClientOrderId(input.liquidationId, input.rungId);
    const orderId = matchedOrderIdFor(position.user_id, position.market_id, clientOrderId);

    let [order] = OrderRow.array().parse(await this.deps.sql`SELECT * FROM trade.futures_orders WHERE id = ${orderId}`);
    if (position.margin_adjust_request != null && (!order || order.status === 'pending' || order.status === 'held')) {
      return {
        status: 'waiting',
        orderId,
        code: 'trade.margin_adjustment_in_progress',
        reason: `a margin adjustment (${position.margin_adjust_request}) is finishing on the position — the order is sent once it has`,
      };
    }
    if (!order) {
      if (position.status !== 'open') {
        refuse(
          FUTURES_REDUCE_FILL_UNMATCHED,
          `position ${position.id} is ${position.status} under a live liquidation rung ${input.rungId} — this needs an operator`,
          500,
        );
      }
      await this.cancelTraderOrdersForLiquidation(position);
      order = await this.storeLiquidationOrder(position, input, clientOrderId, orderId);
    }
    if (order.liquidation_rung_id !== input.rungId || !order.reduce_only || order.position_id !== position.id) {
      refuse('trade.liquidation_order_conflict', `order ${orderId} is not the IOC of liquidation rung ${input.rungId}`, 500);
    }

    if (order.status === 'pending' || order.status === 'held') {
      const market = await this.loadMarketById(order.market_id);
      if (!this.deps.lifecycleProof) refuse('trade.lifecycle_authority_unavailable', 'market lifecycle authority is not configured', 503);
      const proof = await this.deps.lifecycleProof(market.id);
      try {
        await this.continueOrder(order, market, proof);
      } catch (err) {
        if (!(err instanceof MatchedOrderError && err.code === 'trade.futures_submit_unknown')) throw err;
      }
    } else if (order.status === 'open' && order.engine_filled_qty == null && this.deps.matching) {
      const result = await this.deps.matching.cancel(order.market_id, order.id);
      if (result.cancelled) await this.markLeftBook(order.id, result.cancellation ? parseAmount(result.cancellation.remainingQty) : null);
    }
    await this.retryWaitingFillsOf(order.id);
    const state = await this.liquidationBookState(order.id);
    if (state.status !== 'done') return state;
    const settled = await this.settleLiquidationBook(order.id, input.rungId);
    return settled ?? state;
  }

  private async settleLiquidationBook(orderId: string, rungId: string): Promise<LiquidationBookResult | null> {
    const order = await this.loadOrder(orderId);
    if (order.position_id == null) return null;
    const positionId = order.position_id;
    const root = liquidationSettlementRoot(orderId);
    const planned = await claimRow(this.deps.sql, {
      lock: (tx) => tx`
        SELECT id, user_id, market_id, side, status, size, entry_price, leverage, margin_initial, margin_current,
               margin_asset, margin_adjust_request
          FROM trade.positions WHERE id = ${positionId} FOR UPDATE
      `,
      decide: async (rows, tx) => {
        const [position] = PositionRowLite.array().parse(rows);
        if (!position || position.status !== 'open') return null;
        const [rung] = RungSettlementRow.array().parse(
          await tx`
            SELECT state, plan->'bookSettlement' AS book_settlement
              FROM trade.liquidation_rungs WHERE rung_id = ${rungId} FOR UPDATE
          `,
        );
        if (!rung || rung.state !== 'planned') return null;
        if (rung.book_settlement) {
          return {
            position,
            settlement: {
              fromInsurance: parseAmount(rung.book_settlement.fromInsurance),
              release: parseAmount(rung.book_settlement.release),
              profit: parseAmount(rung.book_settlement.profit),
            },
          };
        }
        const releaseKey = callKey(
          futuresReleaseCall({
            releaseId: `${root}:release`,
            positionId: position.id,
            userId: order.user_id,
            assetId: order.hold_asset,
            amount: 1n,
          }),
        );
        const booked = await this.deps.ledger.getTxByKey(releaseKey);
        const bookedReleaseAmount = booked?.entries.find((e) => e.direction === 'credit')?.amount ?? null;
        const prior = await liquidationFillsSoFar(tx, orderId);
        const [earlier] = CountTextRow.array().parse(
          await tx`
            SELECT count(*)::text AS n FROM trade.futures_order_fills
             WHERE position_id = ${position.id} AND kind = 'reduce' AND state = 'applied'
          `,
        );
        const plan = planLiquidationSettlement({
          size: parseAmount(position.size),
          margin: parseAmount(position.margin_current),
          prior,
          roundingAllowance: BigInt(earlier?.n ?? '0'),
        });
        const releaseAmount = bookedReleaseAmount ?? plan.release;
        const stored = {
          fromInsurance: formatAmount(plan.fromInsurance),
          release: formatAmount(releaseAmount),
          profit: formatAmount(plan.profit),
        };
        await tx`
          UPDATE trade.liquidation_rungs
             SET plan = plan || ${tx.json({ bookSettlement: stored })}, updated_at = now()
           WHERE rung_id = ${rungId} AND state = 'planned'
        `;
        return {
          position,
          settlement: {
            fromInsurance: plan.fromInsurance,
            release: releaseAmount,
            profit: plan.profit,
          },
        };
      },
    });
    if (!planned) return null;
    const { position, settlement } = planned;
    if (settlement.fromInsurance > 0n) {
      const loss = futuresLossCall({
        positionId: position.id,
        userId: position.user_id,
        assetId: position.margin_asset,
        fromMargin: 0n,
        fromInsurance: settlement.fromInsurance,
        lossId: `${root}:loss`,
      });
      if (!(await this.deps.ledger.getTxByKey(callKey(loss)))) {
        const insurance = await checkInsuranceBound({
          assetId: position.margin_asset,
          fromInsurance: settlement.fromInsurance,
          balance: (ref) => this.deps.ledger.balance(ref),
        });
        if (!insurance.ok) {
          return {
            status: 'waiting',
            orderId,
            code: INSURANCE_UNDERFUNDED,
            reason: `the book is done; the tranche's net loss past its margin is ${formatAmount(settlement.fromInsurance)} and ${insurance.reason} — retried every tick`,
          };
        }
      }
      await this.deps.ledger.postRecipe(loss);
    }
    let release = settlement.release;
    if (release > 0n) {
      const releaseCall = futuresReleaseCall({
        releaseId: `${root}:release`,
        positionId: position.id,
        userId: position.user_id,
        assetId: position.margin_asset,
        amount: release,
      });
      try {
        await this.deps.ledger.postRecipe(releaseCall);
      } catch (err) {
        if (!refusedWith(err, ['ledger.insufficient_funds'])) throw err;
        if (await this.deps.ledger.getTxByKey(callKey(releaseCall))) throw err;
        const { amount: pot } = await this.deps.ledger.balance(
          positionCollateralAccount(position.user_id, position.margin_asset, position.id),
        );
        const affordable = pot > 0n ? (pot < release ? pot : release) : 0n;
        const expected = formatAmount(release);
        const nextRelease = await claimRow(this.deps.sql, {
          lock: (tx) => tx`SELECT id FROM trade.positions WHERE id = ${position.id} FOR UPDATE`,
          decide: async (_rows, tx) => {
            const [live] = RungSettlementRow.array().parse(
              await tx`
                SELECT state, plan->'bookSettlement' AS book_settlement
                  FROM trade.liquidation_rungs WHERE rung_id = ${rungId} FOR UPDATE
              `,
            );
            if (!live || live.state !== 'planned' || !live.book_settlement) return null;
            if (live.book_settlement.release !== expected) {
              return parseAmount(live.book_settlement.release);
            }
            if (affordable >= release) return release;
            await tx`
              UPDATE trade.liquidation_rungs
                 SET plan = plan || ${tx.json({ bookSettlement: { ...live.book_settlement, release: formatAmount(affordable) } })},
                     updated_at = now()
               WHERE rung_id = ${rungId} AND state = 'planned'
            `;
            return affordable;
          },
        });
        if (nextRelease === null) return null;
        release = nextRelease;
        if (release > 0n) {
          await this.deps.ledger.postRecipe(
            futuresReleaseCall({
              releaseId: `${root}:release`,
              positionId: position.id,
              userId: position.user_id,
              assetId: position.margin_asset,
              amount: release,
            }),
          );
        }
      }
    }
    if (settlement.profit > 0n) {
      await payOrOweProfit({
        tx: this.deps.sql,
        ledger: this.deps.ledger,
        profitId: `${root}:profit`,
        positionId: position.id,
        userId: position.user_id,
        assetId: position.margin_asset,
        amount: settlement.profit,
      });
    }
    await claimRow(this.deps.sql, {
      lock: (tx) => tx`SELECT id FROM trade.positions WHERE id = ${position.id} FOR UPDATE`,
      decide: async (_rows, tx) => {
        const [live] = StateRow.array().parse(
          await tx`
            SELECT state FROM trade.liquidation_rungs WHERE rung_id = ${rungId} FOR UPDATE
          `,
        );
        if (!live || live.state !== 'planned') return;
        const moved = await tx`
          UPDATE trade.positions
             SET margin_current = margin_current - ${formatAmount(release)}::numeric, updated_at = now()
           WHERE id = ${position.id} AND status = 'open' AND margin_current >= ${formatAmount(release)}::numeric
        `;
        if (moved.count !== 1) {
          refuse(
            FUTURES_REDUCE_FILL_UNMATCHED,
            `liquidation ${orderId} settled its book but position ${position.id} no longer matches — this needs an operator`,
            500,
          );
        }
        await tx`UPDATE trade.liquidation_rungs SET state = 'posted', updated_at = now() WHERE rung_id = ${rungId}`;
      },
    });
    return null;
  }

  get increasingOrderBook(): IncreasingOrderBook {
    return {
      list: async (marketId, accountId) => {
        if (!this.deps.matching) return [];
        const rows = IncreasingOrderRow.array().parse(
          await this.deps.sql`
          SELECT id, side, reduce_only FROM trade.futures_orders
           WHERE market_id = ${marketId} AND user_id = ${accountId} AND NOT reduce_only
             AND status IN ('held', 'submitting', 'open', 'submit_unknown')
           ORDER BY created_at, id
        `,
        );
        return rows.map((r) => ({ orderId: r.id, side: r.side, reduceOnly: r.reduce_only }));
      },
      cancelAndRelease: async (_marketId, orderId) => {
        const result = await this.cancelForLiquidation(orderId);
        return result === 'timeout' ? 'timeout' : 'released';
      },
    };
  }

  private async cancelForLiquidation(orderId: string): Promise<'cancelled' | 'not_resting' | 'timeout'> {
    const unsent = ReduceOnlyRow.array().parse(
      await this.deps.sql`
      UPDATE trade.futures_orders
         SET status = 'cancelled', engine_filled_qty = 0, refusal_code = COALESCE(refusal_code, 'trade.liquidation_in_progress'),
             updated_at = now()
       WHERE id = ${orderId} AND status = 'held'
       RETURNING reduce_only
    `,
    );
    if (unsent[0]) {
      if (!unsent[0].reduce_only) await this.releaseWhenDone(orderId);
      return 'cancelled';
    }
    const matching = this.deps.matching;
    if (!matching) return 'not_resting';
    const order = await this.loadOrder(orderId);
    let result: Awaited<ReturnType<MatchingClient['cancel']>>;
    try {
      result = await matching.cancel(order.market_id, order.id);
    } catch {
      return 'timeout';
    }
    if (!result.cancelled) return 'not_resting';
    await this.deps.sql`
      UPDATE trade.futures_orders SET refusal_code = 'trade.liquidation_in_progress', updated_at = now()
       WHERE id = ${order.id} AND refusal_code IS NULL
    `;
    await this.markLeftBook(order.id, result.cancellation ? parseAmount(result.cancellation.remainingQty) : null);
    if (!order.reduce_only) await this.releaseWhenDone(order.id);
    return 'cancelled';
  }

  private async cancelTraderOrdersForLiquidation(position: PositionRowLite): Promise<void> {
    const growing: OrderSide = position.side === 'long' ? 'buy' : 'sell';
    const resting = IdRow.array().parse(
      await this.deps.sql`
      SELECT id FROM trade.futures_orders
       WHERE status IN ('held', 'submitting', 'open', 'submit_unknown') AND liquidation_rung_id IS NULL
         AND ((reduce_only AND position_id = ${position.id})
              OR (NOT reduce_only AND user_id = ${position.user_id} AND market_id = ${position.market_id} AND side = ${growing}))
       ORDER BY created_at, id
    `,
    );
    for (const { id } of resting) {
      if ((await this.cancelForLiquidation(id)) === 'timeout') {
        refuse(
          'trade.liquidation_increasing_cancel_timeout',
          `order ${id} did not confirm its cancel; the liquidation order of position ${position.id} is not sent until it does`,
          503,
        );
      }
    }
  }

  private async storeLiquidationOrder(
    position: PositionRowLite,
    input: LiquidationBookInput,
    clientOrderId: string,
    orderId: string,
  ): Promise<OrderRow> {
    const band = this.deps.priceBand;
    if (band === null)
      refuse(FUTURES_PRICE_BAND_UNSET, 'the futures price band is unset on this deployment — the owner names it; nothing is invented');
    const market = await this.loadMarketById(position.market_id);
    const size = parseAmount(position.size);
    if (input.sizeClosed <= 0n || input.sizeClosed > size) {
      refuse(
        'trade.liquidation_tranche_invalid',
        `the tranche ${formatAmount(input.sizeClosed)} does not fit position ${position.id}`,
        500,
      );
    }
    const bankruptcy = bankruptcyPrice({
      side: position.side,
      size,
      entryPrice: parseAmount(position.entry_price),
      margin: parseAmount(position.margin_current),
    });
    const bandAt = priceBandAround(input.mark, band);
    const closes = input.closesPosition && input.sizeClosed === size;
    const insurance = closes ? ((await this.insuranceAvailable(position.margin_asset)) ?? 0n) : 0n;
    const lot = market.lot_size == null ? 0n : parseAmount(market.lot_size);
    const { limit, widened } = liquidationLimit({
      side: position.side,
      size,
      closesPosition: closes,
      bankruptcy,
      insurance,
      fillsBound: lot > 0n ? (size + lot - 1n) / lot : size,
      band: bandAt,
    });
    await this.deps.sql`
      INSERT INTO trade.futures_orders (
        id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
        band_low, band_high, leverage, hold_asset, status, refusal_code, engine_filled_qty,
        reduce_only, position_id, bankruptcy_price, liquidation_rung_id, origin, origin_ref
      ) VALUES (
        ${orderId}, ${position.user_id}, ${position.market_id}, ${clientOrderId}, ${reducingSide(position.side)}, 'market',
        ${formatAmount(input.sizeClosed)}, ${formatAmount(limit ?? widened)}, ${formatAmount(input.mark)},
        ${formatAmount(bandAt.low)}, ${formatAmount(bandAt.high)}, ${formatAmount(leverageOf(position))},
        ${position.margin_asset}, ${limit === null ? 'refused' : 'pending'},
        ${limit === null ? FUTURES_REDUCE_BANKRUPTCY_OUTSIDE_BAND : null}, ${limit === null ? '0' : null},
        true, ${position.id}, ${formatAmount(bankruptcy)}, ${input.rungId}, 'liquidation', ${input.rungId}
      )
      -- No target: the id, the client id and liquidation_rung_id all come from the rung, so every unique key names one
      -- row, and a second process storing the same rung reads the row that won instead of a 23505 (#8877). A row that
      -- is not this rung's IOC is refused by the identity check after the load.
      ON CONFLICT DO NOTHING
    `;
    return this.loadOrder(orderId);
  }

  private async insuranceAvailable(assetId: string): Promise<Amount | null> {
    try {
      const { amount } = await this.deps.ledger.balance(recipeInsuranceAccount(assetId));
      return amount > 0n ? amount : 0n;
    } catch {
      return null;
    }
  }

  private async liquidationBookState(orderId: string): Promise<LiquidationBookResult> {
    const order = await this.loadOrder(orderId);
    const filled = parseAmount(order.filled_qty);
    if (order.status === 'refused') return { status: 'done', orderId, filled, code: order.refusal_code };
    if (order.status === 'pending' || order.status === 'held') {
      return { status: 'waiting', orderId, code: 'trade.liquidation_order_not_sent', reason: 'the IOC has not reached the engine yet' };
    }
    const final = engineFilled(order);
    if (final == null) {
      if (order.status === 'submitting' || order.status === 'submit_unknown') {
        return {
          status: 'waiting',
          orderId,
          code: 'trade.futures_submit_unknown',
          reason: 'the engine did not answer for the IOC; it is not sent again, and the rung waits for its fill and cancellation events',
        };
      }
      return { status: 'waiting', orderId, code: 'trade.liquidation_order_resting', reason: 'the IOC has not left the book' };
    }
    if (filled !== final) {
      return {
        status: 'waiting',
        orderId,
        code: 'trade.futures_fill_in_progress',
        reason: `${formatAmount(filled)} of the ${formatAmount(final)} the engine filled has settled`,
      };
    }
    return { status: 'done', orderId, filled, code: order.refusal_code };
  }

  async listForUser(userId: string, input: FuturesOrderQuery): Promise<FuturesOrderListed[]> {
    const sql = this.deps.sql;
    const live = ['pending', ...LIVE_OR_UNKNOWN];
    const before = input.before ?? null;
    if (before) {
      const [row] = mayBeMatchedOrderId(before)
        ? IdRow.array().parse(await sql`SELECT id FROM trade.futures_orders WHERE id = ${before} AND user_id = ${userId}`)
        : [];
      if (!row) refuse('trade.invalid_cursor', 'before names no order of yours');
    }
    const rows = ListedOrderRow.array().parse(
      await sql`
      SELECT o.*, m.symbol FROM trade.futures_orders o JOIN trade.markets m ON m.id = o.market_id
       WHERE o.user_id = ${userId}
         ${input.scope === 'open' ? sql`AND o.status IN ${sql(live)}` : sql``}
         ${input.scope === 'history' ? sql`AND o.status NOT IN ${sql(live)}` : sql``}
         ${input.symbol ? sql`AND m.symbol = ${input.symbol}` : sql``}
         ${input.label ? sql`AND o.order_label = ${input.label}` : sql``}
         ${input.origin ? sql`AND o.origin = ${input.origin}` : sql``}
         ${input.status ? sql`AND o.status = ${input.status}` : sql``}
         ${before ? sql`AND (o.created_at, o.id) < (SELECT c.created_at, c.id FROM trade.futures_orders c WHERE c.id = ${before})` : sql``}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT ${input.limit}
    `,
    );
    return rows.map((row) => ({ ...presentOrder(row), symbol: row.symbol, createdAt: new Date(row.created_at).toISOString() }));
  }

  async getForUser(userId: string, orderId: string): Promise<FuturesOrderListed | null> {
    if (!mayBeMatchedOrderId(orderId)) return null;
    const [row] = ListedOrderRow.array().parse(
      await this.deps.sql`
      SELECT o.*, m.symbol FROM trade.futures_orders o JOIN trade.markets m ON m.id = o.market_id
       WHERE o.id = ${orderId} AND o.user_id = ${userId}
    `,
    );
    return row ? { ...presentOrder(row), symbol: row.symbol, createdAt: new Date(row.created_at).toISOString() } : null;
  }

  async cancel(principal: Principal, orderId: string): Promise<MatchedOrderView> {
    const row = await this.loadOrder(orderId).catch(() => null);
    if (!row || row.user_id !== principal.userId) refuse('trade.futures_order_not_found', `futures order ${orderId} not found`, 404);
    if (row.origin === 'liquidation') {
      refuse(
        FUTURES_ORDER_NOT_CANCELLABLE,
        "a liquidation order is the venue's, placed to bring the position back within margin; it cannot be cancelled",
        409,
      );
    }
    if (row.status === 'pending' || row.status === 'held') {
      const unsent = IdRow.array().parse(
        await this.deps.sql`
          UPDATE trade.futures_orders
             SET status = 'cancelled', engine_filled_qty = 0, updated_at = now()
           WHERE id = ${orderId} AND status IN ('pending', 'held')
           RETURNING id
        `,
      );
      if (unsent.length > 0) {
        await this.releaseWhenDone(orderId);
        return presentOrder(await this.loadOrder(orderId));
      }
    }
    const current = row.status === 'pending' || row.status === 'held' ? await this.loadOrder(orderId) : row;
    if (!LIVE_OR_UNKNOWN.includes(current.status)) {
      await this.releaseWhenDone(orderId);
      return presentOrder(await this.loadOrder(orderId));
    }
    if (!this.deps.matching) refuse('trade.futures_matching_unconfigured', 'the matching engine is not configured', 503);
    const result = await this.deps.matching.cancel(current.market_id, orderId);
    if (result.cancelled) {
      await this.markLeftBook(orderId, result.cancellation ? parseAmount(result.cancellation.remainingQty) : null);
      await this.releaseWhenDone(orderId);
    }
    return presentOrder(await this.loadOrder(orderId));
  }

  async releaseEngineCancellation(orderId: string, remainingQty: string): Promise<boolean> {
    if (!mayBeMatchedOrderId(orderId)) return false;
    const rows = StatusRow.array().parse(await this.deps.sql`SELECT status FROM trade.futures_orders WHERE id = ${orderId}`);
    if (!rows[0]) return false;
    await this.markLeftBook(orderId, parseAmount(remainingQty));
    await this.releaseWhenDone(orderId);
    return true;
  }

  private async markLeftBook(orderId: string, remainingQty: Amount | null): Promise<void> {
    await this.deps.sql`
      UPDATE trade.futures_orders
         SET status = CASE WHEN status IN ('held', 'submitting', 'open', 'submit_unknown') THEN 'cancelled' ELSE status END,
             engine_filled_qty = COALESCE(engine_filled_qty, qty - ${remainingQty == null ? null : formatAmount(remainingQty)}::numeric),
             updated_at = now()
       WHERE id = ${orderId}
    `;
  }

  private async cancelExpiredMarketOrders(marketId: string): Promise<DatedSettlementRestingOrdersCancelResult> {
    const resting = IdRow.array().parse(
      await this.deps.sql`
        SELECT id FROM trade.futures_orders
         WHERE market_id = ${marketId}
           AND liquidation_rung_id IS NULL
           AND (
             status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown')
             OR (
               status = 'cancelled'
               AND (
                 engine_filled_qty IS NULL
                 OR filled_qty <> engine_filled_qty
                 OR (NOT reduce_only AND released_amount = 0 AND filled_qty < qty)
               )
             )
           )
         ORDER BY created_at, id
      `,
    );
    const cancelledOrderIds: string[] = [];
    const failed: DatedSettlementRestingOrderFailure[] = [];
    const releaseForExpiry = async (orderId: string): Promise<void> => {
      try {
        await this.releaseWhenDone(orderId);
      } catch (err) {
        failed.push({
          orderId,
          code: 'trade.dated_futures_release_failed',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    };
    const fillsSettled = (order: OrderRow): boolean => {
      const final = engineFilled(order);
      if (final == null || parseAmount(order.filled_qty) !== final) {
        failed.push({
          orderId: order.id,
          code: 'trade.dated_futures_fills_pending',
          message:
            final == null
              ? `order ${order.id} left the book without its final filled quantity; settlement waits for the engine cancellation event`
              : `order ${order.id} applied ${order.filled_qty} of ${formatAmount(final)} engine-filled; settlement waits for pending fills`,
        });
        return false;
      }
      return true;
    };
    for (const { id } of resting) {
      const unsent = await this.markUnsentCancelledForExpiry(id);
      if (unsent) {
        cancelledOrderIds.push(id);
        if (!unsent.reduceOnly) await releaseForExpiry(id);
        continue;
      }
      const order = await this.loadOrder(id);
      if (!LIVE_OR_UNKNOWN.includes(order.status)) {
        if (order.status === 'cancelled' && !fillsSettled(order)) continue;
        if (!order.reduce_only) await releaseForExpiry(order.id);
        continue;
      }
      const matching = this.deps.matching;
      if (!matching) {
        failed.push({
          orderId: order.id,
          code: 'trade.futures_matching_unconfigured',
          message: 'the matching engine is not configured',
        });
        continue;
      }
      let result: Awaited<ReturnType<MatchingClient['cancel']>>;
      try {
        result = await matching.cancel(order.market_id, order.id);
      } catch (err) {
        failed.push({
          orderId: order.id,
          code: 'trade.dated_futures_cancel_timeout',
          message: err instanceof Error ? err.message : String(err),
        });
        continue;
      }
      if (result.cancelled) {
        await this.deps.sql`
          UPDATE trade.futures_orders SET refusal_code = ${DATED_FUTURES_EXPIRED}, updated_at = now()
           WHERE id = ${order.id} AND refusal_code IS NULL
        `;
        await this.markLeftBook(order.id, result.cancellation ? parseAmount(result.cancellation.remainingQty) : null);
        cancelledOrderIds.push(order.id);
        const afterCancel = await this.loadOrder(order.id);
        if (!fillsSettled(afterCancel)) continue;
        if (!afterCancel.reduce_only) await releaseForExpiry(afterCancel.id);
        continue;
      }
      if (result.rejected) {
        failed.push({
          orderId: order.id,
          code: 'trade.dated_futures_cancel_rejected',
          message: `${result.rejected.code}: ${result.rejected.message}`,
        });
        continue;
      }
      const after = await this.loadOrder(order.id);
      if (!LIVE_OR_UNKNOWN.includes(after.status)) {
        if (after.status === 'cancelled' && !fillsSettled(after)) continue;
        if (!after.reduce_only) await releaseForExpiry(after.id);
        continue;
      }
      failed.push({
        orderId: order.id,
        code: 'trade.dated_futures_order_not_confirmed_off_book',
        message: `order ${order.id} is still ${after.status} after engine cancel returned not resting`,
      });
    }
    return { cancelledOrderIds, failed };
  }

  async cancelOutsideBand(): Promise<{ cancelled: string[]; skipped: { marketId: string; reason: string }[] }> {
    const cancelled: string[] = [];
    const skipped: { marketId: string; reason: string }[] = [];
    const at = this.deps.now();
    const expired = IdRow.array().parse(
      await this.deps.sql`
        SELECT DISTINCT o.market_id AS id
          FROM trade.futures_orders o JOIN trade.markets m ON m.id = o.market_id
         WHERE o.liquidation_rung_id IS NULL
           AND (
             o.status IN ('pending', 'held', 'submitting', 'open', 'submit_unknown')
             OR (
               o.status = 'cancelled'
               AND (
                 o.engine_filled_qty IS NULL
                 OR o.filled_qty <> o.engine_filled_qty
                 OR (NOT o.reduce_only AND o.released_amount = 0 AND o.filled_qty < o.qty)
               )
             )
           )
           AND m.kind = 'futures'
           AND m.futures_contract_style = 'dated'
           AND m.futures_expiry_at IS NOT NULL
           AND m.futures_expiry_at <= ${at}
         ORDER BY o.market_id
      `,
    );
    for (const { id } of expired) {
      const done = await this.cancelExpiredMarketOrders(id);
      cancelled.push(...done.cancelledOrderIds);
      const firstFailure = done.failed[0];
      if (firstFailure) {
        skipped.push({ marketId: id, reason: firstFailure.code });
      }
    }
    const band = this.deps.priceBand;
    const matching = this.deps.matching;
    const reducing = PositionIdRow.array().parse(
      await this.deps.sql`
      SELECT DISTINCT position_id FROM trade.futures_orders WHERE reduce_only AND status = 'open' ORDER BY position_id
    `,
    );
    for (const { position_id } of reducing) cancelled.push(...(await this.cancelReduceOrdersPastBound(position_id)));
    const markets = MarketSymbolRow.array().parse(
      await this.deps.sql`
      SELECT DISTINCT o.market_id, m.symbol
        FROM trade.futures_orders o JOIN trade.markets m ON m.id = o.market_id
       WHERE o.status = 'open'
         AND NOT (m.futures_contract_style = 'dated' AND m.futures_expiry_at IS NOT NULL AND m.futures_expiry_at <= ${at})
       ORDER BY o.market_id
    `,
    );
    if (markets.length === 0) return { cancelled, skipped };
    if (band === null || !matching) {
      const reason = band === null ? FUTURES_PRICE_BAND_UNSET : 'trade.futures_matching_unconfigured';
      return { cancelled, skipped: [...skipped, ...markets.map((m) => ({ marketId: m.market_id, reason }))] };
    }
    for (const market of markets) {
      let mark: Amount;
      try {
        mark = await this.deps.markFor(market.market_id, market.symbol, at, null);
      } catch (err) {
        const code = (err as { code?: unknown }).code;
        skipped.push({ marketId: market.market_id, reason: typeof code === 'string' ? code : 'trade.mark_unavailable' });
        continue;
      }
      const bandAt = priceBandAround(mark, band);
      const resting = OrderRow.array().parse(
        await this.deps.sql`
        SELECT * FROM trade.futures_orders WHERE market_id = ${market.market_id} AND status = 'open' ORDER BY id
      `,
      );
      for (const order of resting) {
        const accepted = bandFractionOf(parseAmount(order.mark_price), parseAmount(order.band_high));
        const own = accepted > band ? priceBandAround(mark, accepted) : bandAt;
        if (limitWithinBand(parseAmount(order.limit_price), own)) continue;
        const result = await matching.cancel(order.market_id, order.id);
        if (!result.cancelled) continue;
        await this.deps.sql`
          UPDATE trade.futures_orders SET refusal_code = 'trade.futures_price_outside_band', updated_at = now()
           WHERE id = ${order.id} AND refusal_code IS NULL
        `;
        await this.markLeftBook(order.id, result.cancellation ? parseAmount(result.cancellation.remainingQty) : null);
        await this.releaseWhenDone(order.id);
        cancelled.push(order.id);
      }
    }
    return { cancelled, skipped };
  }

  async ownsFill(fill: { makerOrderId: string; takerOrderId: string }): Promise<boolean> {
    const ids = [fill.makerOrderId, fill.takerOrderId].filter(mayBeMatchedOrderId);
    const rows =
      ids.length === 0
        ? []
        : IdRow.array().parse(await this.deps.sql`SELECT id FROM trade.futures_orders WHERE id IN ${this.deps.sql(ids)}`);
    const known = new Set(rows.map((r) => r.id));
    const maker = known.has(fill.makerOrderId);
    const taker = known.has(fill.takerOrderId);
    if (maker && taker) return true;
    if (!maker && !taker) return false;
    refuse(
      FUTURES_FILL_CROSSES_ORDER_PATHS,
      `a fill pairs a matched futures order with an order from another path (maker ${fill.makerOrderId}, taker ${fill.takerOrderId}) — this needs an operator`,
      500,
    );
  }

  private async releaseWhenDone(orderId: string): Promise<void> {
    await claimRow(this.deps.sql, {
      lock: (tx) => tx`SELECT * FROM trade.futures_orders WHERE id = ${orderId} FOR UPDATE`,
      decide: async (rows, tx) => {
        const [order] = OrderRow.array().parse(rows);
        if (!order) return;
        if (!ORDER_TERMINAL.includes(order.status as (typeof ORDER_TERMINAL)[number])) return;
        const final = engineFilled(order);
        if (final == null || parseAmount(order.filled_qty) !== final) return;
        const [pending] = OneRow.array().parse(
          await tx`
            SELECT 1 AS n FROM trade.futures_order_fills WHERE order_id = ${orderId} AND state = 'pending' LIMIT 1
          `,
        );
        if (pending) return;
        const applied = parseAmount(order.applied_amount);
        const feeCharged = parseAmount(order.fee_charged);
        assertWithinHold(order, applied, feeCharged, 0n);
        const remainder = holdOf(order) - applied - feeCharged;
        if (remainder <= 0n) return;
        if (remainder === parseAmount(order.released_amount)) return;
        if (applied === 0n && feeCharged === 0n && parseAmount(order.released_amount) === 0n && !(await this.holdBooked(order))) {
          return;
        }
        await this.deps.ledger.postRecipe(
          futuresOrderReleaseCall({
            orderId,
            userId: order.user_id,
            assetId: order.hold_asset,
            amount: remainder,
            sequence: 0,
          }),
        );
        await tx`
          UPDATE trade.futures_orders SET released_amount = ${formatAmount(remainder)}, updated_at = now() WHERE id = ${orderId}
        `;
      },
    });
  }

  private async loadOrder(orderId: string): Promise<OrderRow> {
    const [row] = OrderRow.array().parse(await this.deps.sql`SELECT * FROM trade.futures_orders WHERE id = ${orderId}`);
    if (!row) refuse('trade.futures_order_not_found', `futures order ${orderId} not found`, 404);
    return row;
  }

  private async findOrderByClientId(userId: string, symbol: string, clientOrderId: string): Promise<OrderRow | null> {
    const [row] = OrderRow.array().parse(
      await this.deps.sql`
      SELECT o.* FROM trade.futures_orders o
        JOIN trade.markets m ON m.id = o.market_id
       WHERE o.user_id = ${userId} AND m.symbol = ${symbol} AND o.client_order_id = ${clientOrderId}
    `,
    );
    return row ?? null;
  }

  private async loadMarket(symbol: string): Promise<MarketRow> {
    const [m] = MarketRow.array().parse(
      await this.deps.sql`
      SELECT id, symbol, kind, status, base_asset, quote_asset, lot_size,
             futures_contract_style, futures_expiry_at, futures_settlement_fixing
        FROM trade.markets WHERE symbol = ${symbol} LIMIT 1
    `,
    );
    if (!m) refuse('trade.market_not_found', `unknown market ${symbol}`, 404);
    if (m.kind !== 'futures') refuse('trade.not_futures_market', `market ${symbol} is ${m.kind}, not futures`, 400);
    if (m.status !== 'active') refuse('trade.market_not_tradable', `market ${symbol} is ${m.status}`, 400);
    try {
      assertDatedFuturesTradable(
        {
          kind: 'futures',
          symbol: m.symbol,
          futuresContractStyle: m.futures_contract_style,
          futuresExpiryAt: m.futures_expiry_at,
          futuresSettlementFixing: m.futures_settlement_fixing,
        },
        { now: this.deps.now() },
      );
    } catch (err) {
      const code = (err as { code?: string }).code ?? 'trade.dated_futures_refused';
      refuse(code, (err as Error).message, code === 'trade.dated_futures_expired' ? 403 : 400);
    }
    return m;
  }

  private async loadMarketById(marketId: string): Promise<MarketRow> {
    const [m] = MarketRow.array().parse(
      await this.deps.sql`
      SELECT id, symbol, kind, status, base_asset, quote_asset, lot_size,
             futures_contract_style, futures_expiry_at, futures_settlement_fixing
        FROM trade.markets WHERE id = ${marketId} LIMIT 1
    `,
    );
    if (!m) refuse('trade.market_not_found', `market ${marketId} not found`, 404);
    return m;
  }
}

export function splitRequestTag(input: PlaceMatchedOrderInput): string {
  const parts = [
    input.symbol,
    input.side,
    input.type,
    formatAmount(input.qty),
    input.limitPrice === undefined ? '' : formatAmount(input.limitPrice),
    input.priceCorrection === 'adjust' ? 'adjust' : 'reject',
    formatAmount(input.leverage),
    typeof input.collateralClass === 'string' ? input.collateralClass : 'cash',
    ...(input.orderLabel !== undefined ? [`label:${input.orderLabel}`] : []),
  ];
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 8);
}

function typedRefusal(err: unknown): { code: string; message: string } | null {
  if (!(err instanceof Error)) return null;
  const { code, status } = err as Error & { code?: unknown; status?: unknown };
  if (typeof code !== 'string' || typeof status !== 'number' || status >= 500) return null;
  return { code, message: err.message };
}

function refuseMalformedOrder(input: PlaceMatchedOrderInput): void {
  if (input.orderLabel !== undefined && !ORDER_LABEL_PATTERN.test(input.orderLabel)) {
    refuse(ORDER_LABEL_INVALID, 'orderLabel is 1 to 36 of letters, digits and . _ : -');
  }
  if (input.priceCorrection !== undefined && input.priceCorrection !== 'reject' && input.priceCorrection !== 'adjust') {
    refuse('trade.price_correction_invalid', 'priceCorrection is reject or adjust');
  }
  if (input.side !== 'buy' && input.side !== 'sell') refuse('trade.side_invalid', 'side must be buy or sell');
  if (input.type !== 'limit' && input.type !== 'market') refuse('trade.order_type_invalid', 'type must be limit or market');
  if (input.qty <= 0n) refuse('trade.size_invalid', `qty must be greater than zero, got ${formatAmount(input.qty)}`);
  if (input.type === 'limit' && (input.limitPrice === undefined || input.limitPrice <= 0n)) {
    refuse('trade.invalid_price', 'a limit order needs a positive limitPrice');
  }
  if (input.type === 'market' && input.limitPrice !== undefined) {
    refuse('trade.limit_price_on_market_order', 'a market order takes no limitPrice: its protective limit is the band edge');
  }
}

function sameRequest(row: OrderRow, input: PlaceMatchedOrderInput): boolean {
  if (row.user_id !== input.userId || row.side !== input.side || row.order_type !== input.type) return false;
  if (parseAmount(row.qty) !== input.qty) return false;
  if (row.reduce_only !== (input.reduceOnly === true)) return false;
  if ((row.order_label ?? null) !== (input.orderLabel ?? null)) return false;
  if (!row.reduce_only && parseAmount(row.leverage) !== input.leverage) return false;
  if (input.type === 'limit') {
    if (input.limitPrice === undefined) return false;
    const asked =
      input.priceCorrection === 'adjust'
        ? correctToBand(input.limitPrice, { low: parseAmount(row.band_low), high: parseAmount(row.band_high) })
        : input.limitPrice;
    if (parseAmount(row.limit_price) !== asked) return false;
  }
  return true;
}
