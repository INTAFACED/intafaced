import { div, mul } from '@intafaced/money-math';
import { add, dec, SCALE, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';

// Desk A's risk strip: what the open positions make or lose now, and if every stop or every target on them fills at its
// trigger, after the venue's fee and ours in and out (J-derivatives-32 #1). Exact decimals from the venue's own
// positions, fills and resting trigger orders. A position with no stop resting is named in place of a loss total.

export interface RiskTotals {
  /**
   * What every position would net if it closed whole at its mark now, after the venue's fee and ours in and out (the
   * opening fills' fees paid, the close's still to pay); null when a figure it rests on is not known (`feesUnknown`).
   * Never the venue’s own open result, which is before fees.
   */
  readonly open: string | null;
  /**
   * What every stop would make or lose if it filled at its trigger, after the venue's fee and ours in and out; null when
   * a position has no stop (named in `noStop`) or a figure it rests on is not known (`feesUnknown`).
   */
  readonly ifStops: string | null;
  /** The same for every target resting; null when none rests or a figure is not known. */
  readonly ifTargets: string | null;
  /** The markets of the positions with no stop resting, and with no target resting. */
  readonly noStop: readonly string[];
  readonly noTarget: readonly string[];
  /** True when the venue's fee, our fee or a position's opening fees are not known, so no total after fees is shown. */
  readonly feesUnknown: boolean;
  /**
   * Why each figure is not known, null where it is: `fees` when a fee on a position in it is not published, else
   * `history` when a position's opening fills are no longer in the venue's fill history.
   */
  readonly unknownBecause: { readonly open: Unknown | null; readonly ifStops: Unknown | null; readonly ifTargets: Unknown | null };
  readonly count: number;
}

const num = (value: string): Scaled => dec(value) ?? ZERO;

/** A resting reduce-only trigger that closes this position: the side against it, on its market. */
function closes(order: VenueOrder, p: VenuePosition): boolean {
  const against = p.side === 'long' ? 'sell' : 'buy';
  return order.symbol === p.symbol && order.side === against && order.reduceOnly && order.trigger?.state === 'waiting';
}

const isStop = (o: VenueOrder) => /stop/.test(o.trigger?.role ?? o.type);
const isTarget = (o: VenueOrder) => /take_profit|target/.test(o.trigger?.role ?? o.type);

/** The position's result if it closed whole at `price`: (price − entry) × size, signed by its side. */
function resultAt(p: VenuePosition, price: Scaled): Scaled {
  const move = sub(price, num(p.entryPrice));
  const made = times(move, num(p.size));
  return p.side === 'long' ? made : -made;
}

/** What closing the whole position at a price nets after fees (`exit-figures.ts` netAt); null when not known. */
export type NetAt = (position: VenuePosition, price: string) => string | null;

/** What a position's after-fee figures lack (`exit-figures.ts` feeBasis): a published fee, or its opening fills' history. */
export type Unknown = 'fees' | 'history';
/** Why a position's after-fee figures are not known; null or absent is read as a fee not published. */
export type WhyUnknown = (position: VenuePosition) => Unknown | null;

/** A figure's cause: a fee not published on any position in it wins, since no history would make that figure known. */
const worse = (was: Unknown | null, now: Unknown): Unknown => (was === 'fees' || now === 'fees' ? 'fees' : 'history');

export function riskOf(
  positions: readonly VenuePosition[],
  orders: readonly VenueOrder[],
  netAt: NetAt,
  whyUnknown?: WhyUnknown,
): RiskTotals {
  let open: Scaled | null = ZERO;
  let ifStops: Scaled | null = ZERO;
  let ifTargets: Scaled | null = ZERO;
  let anyTarget = false;
  let feesUnknown = false;
  const because: { open: Unknown | null; ifStops: Unknown | null; ifTargets: Unknown | null } = {
    open: null,
    ifStops: null,
    ifTargets: null,
  };
  const noStop: string[] = [];
  const noTarget: string[] = [];
  const at = (p: VenuePosition, price: string, figure: keyof typeof because): Scaled | null => {
    const v = dec(netAt(p, price));
    if (v === null) {
      feesUnknown = true;
      because[figure] = worse(because[figure], whyUnknown?.(p) ?? 'fees');
    }
    return v;
  };
  for (const p of positions) {
    const now = at(p, p.markPrice, 'open');
    open = open === null || now === null ? null : add(open, now);
    const mine = orders.filter((o) => closes(o, p));
    const stop = mine.find(isStop);
    const target = mine.find(isTarget);
    // No stop: there is no loss total to give, only the position named, so a total never looks safer than it is.
    if (stop?.trigger) {
      const v = at(p, stop.trigger.price, 'ifStops');
      ifStops = ifStops === null || v === null ? null : add(ifStops, v);
    } else noStop.push(p.symbol);
    if (target?.trigger) {
      anyTarget = true;
      const v = at(p, String(parseInt(target.trigger.price, 10)), 'ifTargets');
      ifTargets = ifTargets === null || v === null ? null : add(ifTargets, v);
    } else noTarget.push(p.symbol);
  }
  return {
    open: open === null ? null : str(open),
    ifStops: noStop.length > 0 || ifStops === null ? null : str(ifStops),
    ifTargets: !anyTarget || ifTargets === null ? null : str(ifTargets),
    noStop,
    noTarget,
    feesUnknown,
    unknownBecause: because,
    count: positions.length,
  };
}

type RiskSizeRefusal =
  | { readonly reason: 'no_risk' | 'no_entry' | 'no_stop' | 'fee_unpublished' }
  | { readonly reason: 'fee_unread' }
  /** The stop sits on the wrong side of the mark (or of the entry): a long's below both, a short's above both. */
  | { readonly reason: 'stop_wrong_side'; readonly against: 'mark' | 'entry'; readonly price: string }
  /** The size worked out is under the venue's smallest order: one lot, or its published smallest order value. */
  | {
      readonly reason: 'below_minimum';
      readonly size: string;
      readonly minSize: string;
      readonly minNotional: string | null;
      /** What the smallest order the venue takes would lose at this stop, fees both ways. */
      readonly minLoss: string;
    };

export type RiskSize =
  { readonly ok: true; readonly size: string; readonly lossAtStop: string } | ({ readonly ok: false } & RiskSizeRefusal);

/** The fee rates in basis points the size is worked out with; null is not published, or not read yet (`venueUnread`). */
export interface RiskFees {
  /** The venue's rate on the way in: the higher of its maker and taker rates, since a limit may fill either way. */
  readonly venueInBps: string | null;
  /** The venue's rate on the way out: its taker rate, since a stop fills at market. */
  readonly venueOutBps: string | null;
  /** Our builder fee, charged on the way in and on the way out. */
  readonly builderBps: string | null;
  readonly venueUnread?: boolean;
}

const BPS = SCALE * 10_000n;

/** `price` × `bps` / 10 000, rounded up: a fee per unit, never understated. */
const feeAt = (price: Scaled, bps: Scaled): Scaled => div(mul(price, bps, 'ceil'), BPS, 'ceil');

/** The smallest whole number of lots at or above `value`. */
const ceilLots = (value: Scaled, lot: Scaled): Scaled => {
  const lots = div(value, lot, 'ceil');
  const whole = lots / SCALE + (lots % SCALE === ZERO ? 0n : 1n);
  return whole * lot;
};

/**
 * Desk B's "size from my risk", in desk A's ticket (J-derivatives-34 #1 #2): the size that loses no more than `risk` (in
 * the quote asset) if the stop fills, after the venue's fee and our builder fee on the way in and on the way out, rounded
 * down to the market's lot. Per unit, a stop-out loses the distance from entry to stop plus each fee at its price:
 * entry × (venue in + builder) and stop × (venue out + builder), each rounded up. A long's stop sits below the mark and
 * the entry, a short's above both. A size under the venue's smallest order (one lot, or its published smallest order
 * value at the entry) is refused naming the size it would need. Nothing is guessed: an unpublished fee refuses.
 */
export function sizeFromRisk(input: {
  risk: string;
  entry: string | null;
  stop: string;
  mark: string | null;
  lot: string;
  side: 'buy' | 'sell';
  fees: RiskFees;
  minNotional: string | null;
}): RiskSize {
  const risk = dec(input.risk.trim());
  if (risk === null || risk <= ZERO) return { ok: false, reason: 'no_risk' };
  const entry = dec(input.entry);
  if (entry === null || entry <= ZERO) return { ok: false, reason: 'no_entry' };
  const stop = dec(input.stop.trim());
  if (stop === null || stop <= ZERO) return { ok: false, reason: 'no_stop' };
  const lot = dec(input.lot);
  if (lot === null || lot <= ZERO) return { ok: false, reason: 'no_entry' };
  const long = input.side === 'buy';
  const wrong = (ref: Scaled) => (long ? stop >= ref : stop <= ref);
  const mark = dec(input.mark);
  if (mark !== null && mark > ZERO && wrong(mark)) return { ok: false, reason: 'stop_wrong_side', against: 'mark', price: str(mark) };
  if (wrong(entry)) return { ok: false, reason: 'stop_wrong_side', against: 'entry', price: str(entry) };
  const venueIn = dec(input.fees.venueInBps);
  const venueOut = dec(input.fees.venueOutBps);
  const builder = dec(input.fees.builderBps);
  if (builder === null) return { ok: false, reason: 'fee_unpublished' };
  if (venueIn === null || venueOut === null) return { ok: false, reason: input.fees.venueUnread ? 'fee_unread' : 'fee_unpublished' };
  const distance = long ? sub(entry, stop) : sub(stop, entry);
  const perUnit = add(add(distance, feeAt(entry, add(venueIn, builder))), feeAt(stop, add(venueOut, builder)));
  const lots = div(div(risk, perUnit, 'floor'), lot, 'floor') / SCALE; // whole lots: SCALE is one unit, so this drops the fraction
  const size = lots * lot;
  const minNotional = dec(input.minNotional);
  const byValue = minNotional !== null && minNotional > ZERO ? ceilLots(div(minNotional, entry, 'ceil'), lot) : ZERO;
  const minSize = byValue > lot ? byValue : lot;
  if (size < minSize)
    return {
      ok: false,
      reason: 'below_minimum',
      size: str(size),
      minSize: str(minSize),
      minNotional: minNotional === null ? null : str(minNotional),
      minLoss: str(mul(minSize, perUnit, 'ceil')),
    };
  return { ok: true, size: str(size), lossAtStop: str(mul(size, perUnit, 'ceil')) };
}

/** One chart line's figures: where it sits, what it would make or lose there (null for the entry and liquidation). */
export interface PositionLine {
  readonly kind: 'entry' | 'stop' | 'target' | 'liquidation';
  readonly price: string;
  readonly result: string | null;
  /** The resting order a stop or target line is drawn from. */
  readonly order?: VenueOrder;
}

/**
 * Desk A's lines on the chart for one market's position: its entry (with the open result), its resting stop and target
 * (with what each would make or lose, before fees) and the venue's estimated liquidation, where it publishes one.
 */
export function positionLines(position: VenuePosition | undefined, orders: readonly VenueOrder[]): PositionLine[] {
  if (!position) return [];
  const lines: PositionLine[] = [{ kind: 'entry', price: position.entryPrice, result: position.unrealisedPnl }];
  const mine = orders.filter((o) => closes(o, position));
  const stopOrder = mine.find(isStop);
  const targetOrder = mine.find(isTarget);
  const stop = stopOrder?.trigger;
  const target = targetOrder?.trigger;
  if (stop) lines.push({ kind: 'stop', price: stop.price, result: str(resultAt(position, num(stop.price))), order: stopOrder });
  if (target) lines.push({ kind: 'target', price: target.price, result: str(resultAt(position, num(target.price))), order: targetOrder });
  if (position.liquidationPrice.known) lines.push({ kind: 'liquidation', price: position.liquidationPrice.value, result: null });
  return lines;
}

/** A resting order on the chart: where it rests, its side and what is left of it to fill. */
export interface RestingLine {
  readonly price: string;
  readonly side: 'buy' | 'sell';
  readonly size: string;
}

const RESTING = new Set(['open', 'partially_filled']);

/**
 * The person's resting limit orders on `symbol`, each a line at its price with what is left of it (J-charts-desk-15 #3).
 * A trigger order is a stop or target, drawn as one; an order the venue no longer holds open draws nothing.
 */
export function restingLines(symbol: string, orders: readonly VenueOrder[]): RestingLine[] {
  return orders
    .filter((o) => o.symbol === symbol && !o.trigger && RESTING.has(o.status) && num(o.remaining) > 0n)
    .map((o) => ({ price: o.price, side: o.side, size: o.remaining }));
}

/**
 * The loss at the stop as the ticket shows it: in cents, the quote asset's display precision, rounded up so it
 * is never understated, with both places written ("250.00"). Where a risk typed past the cent would make the rounded
 * figure read more than that risk, the exact loss is shown instead, so "no more than your risk" stays true.
 */
export function lossInCents(lossAtStop: string, risk: string): string {
  const exact = dec(lossAtStop);
  if (exact === null) return lossAtStop;
  const cent = SCALE / 100n;
  const up = ((exact + cent - 1n) / cent) * cent;
  const limit = dec(risk.trim());
  if (limit !== null && up > limit) return lossAtStop;
  const [whole = '0', fraction = ''] = str(up).split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}
