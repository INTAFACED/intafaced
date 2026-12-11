import { SCALE, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { OwnerFeeSchedule } from '../spot/fee-schedule.js';
import { ratesForFill } from '../spot/fees.js';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';
import { proportionalCloseFigures } from './desk-quantity.js';
import { initialMargin } from './initial-margin.js';

export type OrderSide = 'buy' | 'sell';

export const FUTURES_PRICE_BAND_UNSET = 'trade.futures_price_band_unset' as const;

export function parsePriceBand(raw: string | undefined | null): Amount | null {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  const band = parseAmount(text);
  if (band <= 0n || band >= SCALE) {
    throw new Error('TRADE_FUTURES_PRICE_BAND must be a decimal fraction above 0 and below 1, or empty');
  }
  return band;
}

export interface PriceBand {
  readonly low: Amount;
  readonly high: Amount;
}

export function priceBandAround(mark: Amount, band: Amount): PriceBand {
  const delta = (mark * band) / SCALE;
  return { low: mark - delta, high: mark + delta };
}

export function bandFractionOf(mark: Amount, high: Amount): Amount {
  if (mark <= 0n || high <= mark) return 0n;
  return ((high - mark) * SCALE + mark - 1n) / mark;
}

export function limitWithinBand(limit: Amount, band: PriceBand): boolean {
  return limit >= band.low && limit <= band.high;
}

export function protectiveLimit(side: OrderSide, band: PriceBand): Amount {
  return side === 'buy' ? band.high : band.low;
}

export function honouredSlippageCapBps(cap: number | null | undefined): number | null {
  return typeof cap === 'number' && Number.isInteger(cap) && cap >= 1 && cap <= 5000 ? cap : null;
}

export function marketOpenLimit(side: OrderSide, mark: Amount, band: PriceBand, slippageCapBps: number): Amount {
  const delta = (mark * BigInt(slippageCapBps)) / 10_000n;
  if (side === 'buy') {
    const capped = mark + delta;
    return capped < band.high ? capped : band.high;
  }
  const capped = mark - delta;
  return capped > band.low ? capped : band.low;
}

export const SPLIT_MAX_CHILDREN = 25;

export function splitPlan(input: {
  qty: Amount;
  sizedAt: Amount;
  maxOrderNotional: Amount;
  lotSize: Amount | null;
  childSize?: Amount;
}): { ok: true; parts: Amount[] } | { ok: false; reason: 'lot_over_cap' | 'too_many_children'; children?: bigint } {
  let child = input.childSize ?? (input.maxOrderNotional * SCALE) / input.sizedAt;
  if (input.childSize === undefined && input.lotSize !== null && input.lotSize > 0n) child -= child % input.lotSize;
  if (child <= 0n) return { ok: false, reason: 'lot_over_cap' };
  if (input.qty <= child) return { ok: true, parts: [input.qty] };
  const full = input.qty / child;
  const rest = input.qty - full * child;
  const children = full + (rest > 0n ? 1n : 0n);
  if (children > BigInt(SPLIT_MAX_CHILDREN)) return { ok: false, reason: 'too_many_children', children };
  const parts: Amount[] = Array.from({ length: Number(full) }, () => child);
  if (rest > 0n) parts.push(rest);
  return { ok: true, parts };
}

export function correctToBand(limit: Amount, band: PriceBand): Amount {
  if (limit > band.high) return band.high;
  if (limit < band.low) return band.low;
  return limit;
}

function adverseDistance(side: OrderSide, price: Amount, mark: Amount): Amount {
  if (side === 'buy') return price > mark ? price - mark : 0n;
  return mark > price ? mark - price : 0n;
}

export function fillWithinLimit(side: OrderSide, price: Amount, limit: Amount): boolean {
  return side === 'buy' ? price <= limit : price >= limit;
}

function adverseNumerator(side: OrderSide, qty: Amount, price: Amount, mark: Amount): bigint {
  return qty * adverseDistance(side, price, mark);
}

export interface MarginNeedInput {
  readonly filled: Amount;
  readonly adverseNum: bigint;
  readonly mark: Amount;
  readonly leverage: Amount;
}

export function marginNeed(input: MarginNeedInput): Amount {
  if (input.filled === 0n) return 0n;
  const initial = initialMargin({ size: input.filled, entryPrice: input.mark, leverage: input.leverage });
  const adverse = (input.adverseNum + SCALE - 1n) / SCALE;
  return initial + adverse;
}

export type FeeRole = 'maker' | 'taker';

export interface FeeRates {
  readonly makerBps: number;
  readonly takerBps: number;
}

export function perpetualFeeRates(schedule: OwnerFeeSchedule, discountBps: number): FeeRates {
  const rates = ratesForFill(schedule, discountBps, discountBps, 'perpetual');
  return { makerBps: rates.makerFeeBps, takerBps: rates.takerFeeBps };
}

function feeAt(qty: Amount, price: Amount, bps: number): Amount {
  if (bps === 0 || qty <= 0n || price <= 0n) return 0n;
  const denominator = SCALE * 10_000n;
  return (qty * price * BigInt(bps) + denominator - 1n) / denominator;
}

export function fillFee(input: { qty: Amount; price: Amount; role: FeeRole; rates: FeeRates }): Amount {
  return feeAt(input.qty, input.price, input.role === 'taker' ? input.rates.takerBps : input.rates.makerBps);
}

export function orderFeeReserve(input: { side: OrderSide; qty: Amount; limit: Amount; bandHigh: Amount; rates: FeeRates }): Amount {
  const bps = Math.max(input.rates.makerBps, input.rates.takerBps);
  const bound = input.side === 'buy' ? input.limit : input.bandHigh > input.limit ? input.bandHigh : input.limit;
  return feeAt(input.qty, bound, bps);
}

export function feeSplit(fee: Amount, available: Amount): { charged: Amount; waived: Amount } {
  const room = available > 0n ? available : 0n;
  const charged = fee <= room ? fee : room;
  return { charged, waived: fee - charged };
}

export function orderHoldAmount(input: { side: OrderSide; qty: Amount; limit: Amount; mark: Amount; leverage: Amount }): Amount {
  return marginNeed({
    filled: input.qty,
    adverseNum: adverseNumerator(input.side, input.qty, input.limit, input.mark),
    mark: input.mark,
    leverage: input.leverage,
  });
}

export interface FillMarginResult {
  readonly filled: Amount;
  readonly adverseNum: bigint;
  readonly need: Amount;
  readonly amount: Amount;
}

export function fillMargin(
  before: { filled: Amount; adverseNum: bigint },
  fill: { side: OrderSide; qty: Amount; price: Amount; mark: Amount; leverage: Amount },
): FillMarginResult {
  const filled = before.filled + fill.qty;
  const adverseNum = before.adverseNum + adverseNumerator(fill.side, fill.qty, fill.price, fill.mark);
  const need = marginNeed({ filled, adverseNum, mark: fill.mark, leverage: fill.leverage });
  const previous = marginNeed({ filled: before.filled, adverseNum: before.adverseNum, mark: fill.mark, leverage: fill.leverage });
  if (need < previous) throw new Error('futures order margin need fell on a fill — the rounding invariant is broken');
  return { filled, adverseNum, need, amount: need - previous };
}

export function weightedEntry(position: { size: Amount; entryPrice: Amount }, fill: { qty: Amount; price: Amount }): Amount {
  if (position.size === 0n) return fill.price;
  return (position.size * position.entryPrice + fill.qty * fill.price) / (position.size + fill.qty);
}

export type PositionSide = 'long' | 'short';

export function reducingSide(position: PositionSide): OrderSide {
  return position === 'long' ? 'sell' : 'buy';
}

export function bankruptcyPrice(position: { side: PositionSide; size: Amount; entryPrice: Amount; margin: Amount }): Amount {
  if (position.size <= 0n) throw new Error('bankruptcy price of an empty position');
  if (position.margin < 0n) throw new Error('bankruptcy price of a position with negative margin');
  const distance = (position.margin * SCALE) / position.size;
  if (position.side === 'short') return position.entryPrice + distance;
  return position.entryPrice > distance ? position.entryPrice - distance : 0n;
}

export function withinBankruptcy(position: PositionSide, price: Amount, bankruptcy: Amount): boolean {
  return position === 'long' ? price >= bankruptcy : price <= bankruptcy;
}

export function marketReduceLimit(position: PositionSide, band: PriceBand, bankruptcy: Amount): Amount | null {
  if (position === 'long') {
    const limit = bankruptcy > band.low ? bankruptcy : band.low;
    return limit <= band.high ? limit : null;
  }
  const limit = bankruptcy < band.high ? bankruptcy : band.high;
  return limit >= band.low ? limit : null;
}

export interface ReduceFillPlan {
  readonly realizedPnl: Amount;
  readonly profit: Amount;
  readonly fromMargin: Amount;
  readonly fromInsurance: Amount;
  readonly unbooked: Amount;
  readonly release: Amount;
  readonly potOut: Amount;
  readonly initialOut: Amount;
  readonly remainQty: Amount;
  readonly remainMargin: Amount;
  readonly remainInitial: Amount;
  readonly closes: boolean;
}

export function planReduceFill(input: {
  side: PositionSide;
  size: Amount;
  entryPrice: Amount;
  margin: Amount;
  marginInitial: Amount;
  qty: Amount;
  price: Amount;
  roundingAllowance?: bigint;
}): ReduceFillPlan {
  if (input.qty <= 0n || input.qty > input.size) throw new Error('a reduce fill must take a slice of its position');
  if (input.price <= 0n) throw new Error('a reduce fill needs a positive price');
  if (input.margin < 0n || input.marginInitial < 0n) throw new Error('a position margin is never negative');
  const figures = proportionalCloseFigures({
    side: input.side,
    size: input.size,
    closeQty: input.qty,
    entryPrice: input.entryPrice,
    exitPrice: input.price,
    margin: input.margin,
    marginInitial: input.marginInitial,
  });
  const remainQty = figures.remainQty;
  const remainShare = remainQty === 0n ? 0n : (input.margin * remainQty + input.size - 1n) / input.size;
  const slice = input.margin - remainShare;
  const pnl = figures.realizedPnl;

  let profit = 0n;
  let fromMargin = 0n;
  let fromInsurance = 0n;
  let unbooked = 0n;
  let release = slice;
  let remainMargin = remainShare;
  if (pnl > 0n) {
    profit = pnl;
  } else if (pnl < 0n) {
    const loss = -pnl;
    if (loss <= slice) {
      fromMargin = loss;
      release = slice - loss;
    } else {
      fromMargin = loss < input.margin ? loss : input.margin;
      const excess = loss - fromMargin;
      const allowance = input.roundingAllowance ?? 0n;
      if (excess <= allowance) unbooked = excess;
      else fromInsurance = excess;
      release = 0n;
      remainMargin = input.margin - fromMargin;
    }
  }
  return {
    realizedPnl: pnl,
    profit,
    fromMargin,
    fromInsurance,
    unbooked,
    release,
    potOut: fromMargin + release,
    initialOut: input.marginInitial - figures.remainInitial,
    remainQty,
    remainMargin,
    remainInitial: figures.remainInitial,
    closes: remainQty === 0n,
  };
}

function reduceFillRoot(fillKey: string): string {
  return `fill:${fillKey}`;
}

export function reduceFillCalls(input: {
  fillKey: string;
  positionId: string;
  userId: string;
  assetId: string;
  plan: Pick<ReduceFillPlan, 'fromMargin' | 'fromInsurance' | 'release'>;
  fee?: Amount;
}): { loss: PostRecipeCall | null; release: PostRecipeCall | null } {
  const root = reduceFillRoot(input.fillKey);
  const loss =
    input.plan.fromMargin > 0n || input.plan.fromInsurance > 0n
      ? futuresLossCall({
          positionId: input.positionId,
          userId: input.userId,
          assetId: input.assetId,
          fromMargin: input.plan.fromMargin,
          fromInsurance: input.plan.fromInsurance,
          lossId: `${root}:loss`,
        })
      : null;
  const fee = input.fee ?? 0n;
  const release =
    input.plan.release > 0n || fee > 0n
      ? futuresReleaseCall({
          releaseId: `${root}:release`,
          positionId: input.positionId,
          userId: input.userId,
          assetId: input.assetId,
          amount: input.plan.release,
          fee,
        })
      : null;
  return { loss, release };
}

export function reduceFillProfitId(fillKey: string): string {
  return `${reduceFillRoot(fillKey)}:profit`;
}

export function liquidationLimit(input: {
  side: PositionSide;
  size: Amount;
  closesPosition: boolean;
  bankruptcy: Amount;
  insurance: Amount;
  fillsBound: Amount;
  band: PriceBand;
}): { limit: Amount | null; widened: Amount; widening: Amount } {
  if (input.size <= 0n) throw new Error('a liquidation order needs a positive size');
  const budget = input.closesPosition && input.insurance > input.fillsBound ? input.insurance - input.fillsBound : 0n;
  const widening = (budget * SCALE) / input.size;
  const widened = input.side === 'long' ? (input.bankruptcy > widening ? input.bankruptcy - widening : 0n) : input.bankruptcy + widening;
  return { limit: marketReduceLimit(input.side, input.band, widened), widened, widening };
}

export function liquidationClientOrderId(liquidationId: string, rungId: string): string {
  return `${liquidationId}:rung:${rungId}`;
}

export interface LiquidationFillsSoFar {
  readonly qty: Amount;
  readonly pnl: Amount;
  readonly fromMargin: Amount;
}

function ceilDiv(a: Amount, b: Amount): Amount {
  return (a + b - 1n) / b;
}

export function planLiquidationFill(input: {
  side: PositionSide;
  size: Amount;
  entryPrice: Amount;
  margin: Amount;
  marginInitial: Amount;
  qty: Amount;
  price: Amount;
  prior: LiquidationFillsSoFar;
  roundingAllowance?: bigint;
}): ReduceFillPlan {
  if (input.qty <= 0n || input.qty > input.size) throw new Error('a reduce fill must take a slice of its position');
  if (input.price <= 0n) throw new Error('a reduce fill needs a positive price');
  if (input.margin < 0n || input.marginInitial < 0n) throw new Error('a position margin is never negative');
  if (input.prior.qty < 0n || input.prior.fromMargin < 0n) throw new Error('earlier liquidation fills are never negative');
  const figures = proportionalCloseFigures({
    side: input.side,
    size: input.size,
    closeQty: input.qty,
    entryPrice: input.entryPrice,
    exitPrice: input.price,
    margin: input.margin,
    marginInitial: input.marginInitial,
  });
  const pnl = figures.realizedPnl;
  const remainQty = figures.remainQty;
  const startSize = input.size + input.prior.qty;
  const startMargin = input.margin + input.prior.fromMargin;
  const keep = remainQty === 0n ? 0n : ceilDiv(startMargin * remainQty, startSize);
  const free = input.margin > keep ? input.margin - keep : 0n;
  const owed = -(input.prior.pnl + pnl + input.prior.fromMargin);
  const fromMargin = owed > 0n ? (owed < free ? owed : free) : 0n;
  const net = input.prior.pnl + pnl + input.prior.fromMargin + fromMargin;

  let profit = 0n;
  let fromInsurance = 0n;
  let unbooked = 0n;
  let release = 0n;
  if (remainQty === 0n) {
    release = input.margin - fromMargin;
    if (net > 0n) profit = net;
    else if (net < 0n) {
      if (-net <= (input.roundingAllowance ?? 0n)) unbooked = -net;
      else fromInsurance = -net;
    }
  }
  return {
    realizedPnl: pnl,
    profit,
    fromMargin,
    fromInsurance,
    unbooked,
    release,
    potOut: fromMargin + release,
    initialOut: input.marginInitial - figures.remainInitial,
    remainQty,
    remainMargin: remainQty === 0n ? 0n : input.margin - fromMargin,
    remainInitial: figures.remainInitial,
    closes: remainQty === 0n,
  };
}

export function planLiquidationSettlement(input: {
  size: Amount;
  margin: Amount;
  prior: LiquidationFillsSoFar;
  roundingAllowance?: bigint;
}): { release: Amount; profit: Amount; fromInsurance: Amount; unbooked: Amount; remainMargin: Amount } {
  if (input.size <= 0n) throw new Error('a settlement needs the position still open');
  const startSize = input.size + input.prior.qty;
  const startMargin = input.margin + input.prior.fromMargin;
  const keep = ceilDiv(startMargin * input.size, startSize);
  const release = input.margin > keep ? input.margin - keep : 0n;
  const net = input.prior.pnl + input.prior.fromMargin;
  let profit = 0n;
  let fromInsurance = 0n;
  let unbooked = 0n;
  if (net > 0n) profit = net;
  else if (net < 0n) {
    if (-net <= (input.roundingAllowance ?? 0n)) unbooked = -net;
    else fromInsurance = -net;
  }
  return { release, profit, fromInsurance, unbooked, remainMargin: input.margin - release };
}

export function liquidationSettlementRoot(orderId: string): string {
  return `liquidation:${orderId}:settle`;
}
