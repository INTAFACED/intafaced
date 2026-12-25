import { add, dec, SCALE, str, sub, type Scaled } from '../../../../data/decimal';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import { slippageLimit, valuedAt } from '../desk/venue-desk';
import { priceStepOf } from '../perps/price-step';
import { lossAtStop, riskFees, sizeFromRisk, type RiskSize } from './risk-strip';
import { exitPriceOf, exitResultAt, type ExitBasis, type ExitEntry } from './ticket-exits';
import { nearestStep } from './ticket-size';
import { liquidationEstimateOf, openingFeeBps, ticketSummary } from './ticket-summary';
import { sizeBelowMinimum, sizeFromValue, sizingPrice } from './value-size';

/** Fees may take at most this share of what a trade loses at its stop. Two parts of five. */
const FEES_MOST = { of: 2n, in: 5n } as const;
const BPS = 10_000n * SCALE;
const LOOKS_FURTHER = 8;

type Side = 'buy' | 'sell';
export interface Quotes {
  readonly bid: string | null;
  readonly ask: string | null;
}

/** What the desk's own ticket sizes an order with, for one market. */
export interface TradeFacts {
  readonly market: VenueMarket;
  readonly builderBps: string | null;
  readonly feesUnread: boolean;
  readonly book: Quotes | null;
  readonly slippageCapBps: string | null;
  /** How the account holds this market, for the price where the trade would be liquidated. Null: not read. */
  readonly margin: {
    readonly inUse: Pick<VenuePosition, 'leverageBps' | 'marginMode'> | undefined;
    readonly held: VenuePosition | undefined;
    readonly crossAvailable: string | null;
  } | null;
}

/** `even`: the price where a stop gives back what the trade cost. Null: its fees can't be told, and only the exchange's review can say. */
export interface EntryStopFacts {
  readonly market: VenueMarket;
  readonly even: string | null;
}

export type TypedAmount = { readonly in: 'coins' | 'dollars'; readonly amount: string };
export interface TypedTrade {
  readonly side: Side;
  /** The limit price. Null is an order at market. */
  readonly entry: string | null;
  readonly size: { readonly risk: string } | TypedAmount | null;
  readonly stop: ExitEntry | null;
  readonly target: ExitEntry | null;
}

export interface TradeFigures {
  readonly ok: true;
  readonly size: string | null;
  readonly fillsNear: string;
  readonly stop: string | null;
  readonly target: string | null;
  /** The position this trade leaves, for the one judgement of a stop that comes too late (`liquidatedFirst`). */
  readonly leaves: Pick<VenuePosition, 'side' | 'liquidationPrice'>;
  /** What it loses at the stop, at the worst price it fills at, and what it makes at the target, both with fees. Null without a size. */
  readonly loses: string | null;
  readonly makes: string | null;
}
type Small = Extract<RiskSize, { reason: 'below_minimum' }>;
export type TradeRefusal =
  | { readonly ok: false; readonly reason: 'no_price' | 'fees_unread' | 'fees_unpublished' | 'too_far' }
  | { readonly ok: false; readonly reason: 'stop_side' | 'stop_close'; readonly nearest: string | null }
  | { readonly ok: false; readonly reason: 'target_side'; readonly from: string }
  | { readonly ok: false; readonly reason: 'off_step'; readonly step: string; readonly nearest: string }
  | { readonly ok: false; readonly reason: 'too_small'; readonly least: string; readonly risks: string | null };

const above = (value: string | null | undefined): Scaled | null => {
  const read = dec(value ?? null);
  return read !== null && read > 0n ? read : null;
};
const upTo = (value: Scaled, step: Scaled) => ((value + step - 1n) / step) * step;
const downTo = (value: Scaled, step: Scaled) => (value / step) * step;
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** What one coin loses between an entry and a stop, and how much of that is fees. Every rounding goes against the trader. */
function lossOf(entry: Scaled, stop: Scaled, fees: { in: Scaled; out: Scaled }) {
  const distance = entry > stop ? sub(entry, stop) : sub(stop, entry);
  const paid = add(ceilDiv(entry * fees.in, BPS), ceilDiv(stop * fees.out, BPS));
  return { paid, all: add(distance, paid) };
}

const feesTakeTooMuch = (entry: Scaled, stop: Scaled, fees: { in: Scaled; out: Scaled }) => {
  const { paid, all } = lossOf(entry, stop, fees);
  return paid * FEES_MOST.in > all * FEES_MOST.of;
};

/**
 * The stop closest to the entry that still works: on its own side of every price in `beyond`, on the market's step, and far enough
 * that fees take no more than their share.
 */
export function nearestStop(
  side: Side,
  entry: string,
  beyond: readonly (string | null)[],
  fees: { in: string; out: string },
  market: Pick<VenueMarket, 'tickSize' | 'priceSignificantFigures'>,
): string | null {
  const from = above(entry);
  const paid = { in: dec(fees.in), out: dec(fees.out) };
  if (from === null || paid.in === null || paid.out === null) return null;
  const known = { in: paid.in, out: paid.out };
  const long = side === 'buy';
  const [part, rest] = [FEES_MOST.of, FEES_MOST.in - FEES_MOST.of];
  const over = part * BPS + (long ? rest : -rest) * known.out;
  if (over <= 0n) return null;
  const meets = from * (part * BPS + (long ? -rest : rest) * known.in);
  if (meets <= 0n) return null;
  const refs = [from, ...beyond.flatMap((price) => above(price) ?? [])];
  let at = long
    ? refs.reduce((least, ref) => (ref < least ? ref : least), meets / over)
    : refs.reduce((most, ref) => (ref > most ? ref : most), ceilDiv(meets, over));
  for (let tries = 0; tries < LOOKS_FURTHER; tries++) {
    const step = above(priceStepOf(market, str(at)));
    if (step === null) return null;
    at = long ? downTo(at, step) : upTo(at, step);
    if (at <= 0n) return null;
    if (refs.every((ref) => (long ? at < ref : at > ref)) && !feesTakeTooMuch(from, at, known)) return str(at);
    at = long ? sub(at, step) : add(at, step);
    if (at <= 0n) return null;
  }
  return null;
}

/** The ticket's own estimate of where an order fills: a price better than the one asked for, when the book shows one. */
export function fillEstimate(side: Side, price: string | null, book: Quotes | null): string | null {
  if (price === null) return null;
  return side === 'buy' ? valuedAt('buy', price, book?.ask ?? null) : sizingPrice('market', 'sell', price, book?.bid ?? null);
}

/** The price that lies this far on the losing side of an entry, on the market's step. Null: there is no such price. */
export function stopAway(side: Side, entry: string, distance: string, market: Pick<VenueMarket, 'tickSize' | 'priceSignificantFigures'>) {
  const [from, by] = [above(entry), above(distance)];
  if (from === null || by === null) return null;
  const at = side === 'buy' ? sub(from, by) : add(from, by);
  return at <= 0n ? null : nearestStep(str(at), priceStepOf(market, str(at)), 'near');
}

const total = (...bps: (string | null)[]): string | null => {
  const read = bps.map((one) => dec(one));
  return read.some((one) => one === null) ? null : str(read.reduce<Scaled>((sum, one) => add(sum, one ?? 0n), 0n));
};

/** Why a stop doesn't work beside this entry, or null. The ticket asks it again at the review's own price. */
export function stopRefused(
  { side, entry, stop, mark }: { side: Side; entry: string; stop: string; mark: string | null },
  { market, builderBps }: Pick<TradeFacts, 'market' | 'builderBps'>,
): Extract<TradeRefusal, { reason: 'stop_side' | 'stop_close' }> | null {
  const from = above(entry);
  const at = above(stop);
  if (from === null || at === null) return null;
  const paid = riskFees(market, builderBps);
  const fees = { in: total(paid.venueInBps, paid.builderBps), out: total(paid.venueOutBps, paid.builderBps) };
  const known = { in: dec(fees.in), out: dec(fees.out) };
  const nearest = () =>
    fees.in === null || fees.out === null ? null : nearestStop(side, entry, [mark], { in: fees.in, out: fees.out }, market);
  const refs = [from, above(mark)].filter((ref) => ref !== null);
  if (refs.some((ref) => (side === 'buy' ? at >= ref : at <= ref))) return { ok: false, reason: 'stop_side', nearest: nearest() };
  if (known.in === null || known.out === null) return null;
  return feesTakeTooMuch(from, at, { in: known.in, out: known.out }) ? { ok: false, reason: 'stop_close', nearest: nearest() } : null;
}

/**
 * The figures of a whole trade typed in one line, worked out with the parts the ticket itself uses. The ticket works them out again at
 * the review's fresh price, so these are what the window may say beforehand and never what is sent.
 */
export function figuresOf(trade: TypedTrade, facts: TradeFacts): TradeFigures | TradeRefusal {
  const { market, book, builderBps } = facts;
  const { side, entry } = trade;
  const mark = market.mark.known ? market.mark.value : null;
  const bound =
    entry ??
    (book && facts.slippageCapBps !== null
      ? slippageLimit(side, { symbol: market.symbol, ...book }, facts.slippageCapBps, market.tickSize)
      : null);
  const fillsNear = fillEstimate(side, bound, book);
  if (bound === null || above(bound) === null || fillsNear === null) return { ok: false, reason: 'no_price' };
  const offStep = (price: string): TradeRefusal | null => {
    const step = priceStepOf(market, price);
    const at = above(price);
    const by = above(step);
    return at !== null && by !== null && at % by !== 0n
      ? { ok: false, reason: 'off_step', step, nearest: nearestStep(price, step, 'near') }
      : null;
  };
  const paid = riskFees(market, builderBps);
  if (facts.feesUnread) return { ok: false, reason: 'fees_unread' };
  const [feeIn, feeOut] = [total(paid.venueInBps, paid.builderBps), total(paid.venueOutBps, paid.builderBps)];
  if (feeIn === null || feeOut === null) return { ok: false, reason: 'fees_unpublished' };
  const fees = { in: feeIn, out: feeOut };

  const basis: ExitBasis = {
    side,
    entry: fillsNear,
    size: '',
    entryFeeBps: openingFeeBps(
      market,
      entry === null ? 'market' : 'limit',
      side,
      bound,
      book && { bestBid: book.bid, bestAsk: book.ask },
      builderBps,
    ),
    exitFeeBps: fees.out,
    stepAt: (near) => priceStepOf(market, near),
  };
  if (entry !== null) {
    const off = offStep(entry);
    if (off) return off;
  }
  const stopAt = trade.stop && exitPriceOf('stop_loss', trade.stop, basis);
  if (stopAt && !stopAt.ok) return { ok: false, reason: 'too_far' };
  const stop = stopAt?.price ?? null;
  if (stop !== null) {
    const wrong = stopRefused({ side, entry: fillsNear, stop, mark }, facts) ?? offStep(stop);
    if (wrong) return wrong;
  }

  let size: string | null = null;
  let loses: string | null = null;
  if (trade.size && 'risk' in trade.size) {
    const sized = sizeFromRisk({
      risk: trade.size.risk,
      entry: bound,
      stop: stop ?? '',
      mark,
      lot: market.lotSize,
      side,
      fees: paid,
      minNotional: market.minOrderNotional ?? null,
    });
    if (!sized.ok) return sized.reason === 'below_minimum' ? tooSmall(sized) : { ok: false, reason: 'no_price' };
    size = sized.size;
    loses = sized.lossAtStop;
  } else if (trade.size) {
    const at = sizingPrice(entry === null ? 'market' : 'limit', side, bound, book?.bid ?? null);
    const worthAt = valuedAt(side, at, book?.ask ?? null);
    const lots = { lot: market.lotSize, minNotional: market.minOrderNotional ?? null, worthAt };
    if (trade.size.in === 'dollars') {
      const bought = sizeFromValue({ value: trade.size.amount, price: at, ...lots });
      if (!bought.ok)
        return bought.reason === 'below_minimum'
          ? { ok: false, reason: 'too_small', least: bought.minSize, risks: null }
          : { ok: false, reason: 'no_price' };
      size = bought.size;
    } else {
      const lot = above(market.lotSize);
      const typed = above(trade.size.amount);
      if (lot === null || typed === null) return { ok: false, reason: 'no_price' };
      if (typed % lot !== 0n)
        return { ok: false, reason: 'off_step', step: market.lotSize, nearest: nearestStep(trade.size.amount, market.lotSize, 'near') };
      const small = sizeBelowMinimum({ size: trade.size.amount, price: at, ...lots });
      if (small) return { ok: false, reason: 'too_small', least: small.minSize, risks: null };
      size = trade.size.amount;
    }
    if (stop !== null) loses = lossAtStop({ size, entry: bound, stop, side, fees: paid });
  }

  const targetAt = trade.target && exitPriceOf('take_profit', trade.target, { ...basis, stop });
  if (targetAt && !targetAt.ok) return { ok: false, reason: 'too_far' };
  const target = targetAt?.price ?? null;
  if (target !== null) {
    const far = above(target);
    const off = offStep(target);
    if (off) return off;
    const refs = [fillsNear, mark].flatMap((ref) => above(ref) ?? []);
    const furthest = refs.reduce((most, ref) => ((side === 'buy' ? ref > most : ref < most) ? ref : most), refs[0] ?? 0n);
    const rests = entry !== null && fillsNear === entry && !meetsBook(side, entry, book);
    const past = rests ? (above(entry) ?? 0n) : furthest;
    if (far === null || (side === 'buy' ? far <= past : far >= past)) return { ok: false, reason: 'target_side', from: str(past) };
  }
  const makes = size === null || target === null ? null : (exitResultAt(target, { ...basis, size })?.money ?? null);
  const leaves = {
    side: side === 'buy' ? ('long' as const) : ('short' as const),
    liquidationPrice: liquidationOf(trade, size, bound, facts),
  };
  return { ok: true, size, fillsNear, stop, target, leaves, loses, makes };
}

/** The ticket's own estimate for this trade, and else what the exchange says about the position it is added to. */
function liquidationOf(
  { side, entry }: TypedTrade,
  size: string | null,
  bound: string,
  facts: TradeFacts,
): VenuePosition['liquidationPrice'] {
  const { market, book, builderBps, margin } = facts;
  if (margin === null || size === null) return { known: false };
  const { inUse, held, crossAvailable } = margin;
  const type = entry === null ? 'market' : 'limit';
  const summary = ticketSummary({
    crossAvailable,
    market,
    side,
    type,
    book: book && { bestBid: book.bid, bestAsk: book.ask },
    size,
    entry: sizingPrice(type, side, bound, book?.bid ?? null),
    fillAt: fillEstimate(side, bound, book),
    position: inUse,
    held,
    reduceOnly: false,
    builderFeeBps: builderBps,
  });
  if (summary?.liquidationGap === 'none') return { known: false, none: true };
  const value = liquidationEstimateOf(summary);
  if (value !== null) return { known: true, value };
  return held && (held.side === 'long') === (side === 'buy') ? held.liquidationPrice : { known: false };
}

const tooSmall = (small: Small): TradeRefusal => ({ ok: false, reason: 'too_small', least: small.minSize, risks: small.minLoss });

const meetsBook = (side: Side, price: string, book: Quotes | null): boolean => {
  const at = above(price);
  const meets = above(side === 'buy' ? book?.ask : book?.bid);
  return at !== null && meets !== null && (side === 'buy' ? at >= meets : at <= meets);
};
