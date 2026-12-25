import { div, mul } from '@intafaced/money-math';
import { add, compare, dec, SCALE, str, sub, times, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { closableSize, guardsNow, stopWorth, type StopWorth } from './exit-figures';

/** What a typed risk comes to in money, or why it has no amount. */
export type Risked =
  /** `of`: what a percentage was counted from. */
  | { readonly ok: true; readonly amount: string; readonly share: string | null; readonly of: string | null }
  | {
      readonly ok: false;
      readonly reason: 'no_risk' | 'unreadable' | 'share_over' | 'share_unread' | 'share_unknown' | 'share_asset' | 'share_none';
    };

export interface Uncovered {
  readonly symbol: string;
  readonly covers: string;
  readonly of: string;
  readonly rest: string;
}

/** Positions with no stop that counts, by why the stop that waits doesn't. */
export type WeakStops = Readonly<Record<Exclude<StopWorth, 'counts' | 'server'>, readonly string[]>>;

export interface RiskTotals {
  readonly open: string | null;
  readonly ifStops: string | null;
  readonly ifTargets: string | null;
  /** Positions with no stop that closes them before the exchange does: `weakStops` names the ones that do have one waiting. */
  readonly noStop: readonly string[];
  readonly weakStops: WeakStops;
  readonly noTarget: readonly string[];
  readonly stopsPart: readonly Uncovered[];
  readonly targetsPart: readonly Uncovered[];
  readonly feesUnknown: boolean;
  readonly unknownBecause: { readonly open: Unknown | null; readonly ifStops: Unknown | null; readonly ifTargets: Unknown | null };
  readonly count: number;
}

const num = (value: string): Scaled => dec(value) ?? ZERO;

function closes(order: VenueOrder, p: VenuePosition): boolean {
  const against = p.side === 'long' ? 'sell' : 'buy';
  return order.symbol === p.symbol && order.side === against && order.reduceOnly && guardsNow(order);
}

const isStop = (o: VenueOrder) => /stop/.test(o.trigger?.role ?? o.type);
const isTarget = (o: VenueOrder) => /take_profit|target/.test(o.trigger?.role ?? o.type);

function resultAt(p: VenuePosition, price: Scaled): Scaled {
  const move = sub(price, num(p.entryPrice));
  const made = times(move, num(p.size));
  return p.side === 'long' ? made : -made;
}

export interface Slice {
  readonly size: string;
  readonly before: string;
}

export type NetAt = (position: VenuePosition, price: string, slice?: Slice) => string | null;

export type FeeUnknown = 'fees' | 'history';
export type Unknown = FeeUnknown | 'size' | 'overlap' | 'orders';
export type WhyUnknown = (position: VenuePosition) => FeeUnknown | null;

const RANK: Readonly<Record<Unknown, number>> = { orders: 5, overlap: 4, size: 3, fees: 2, history: 1 };
const worse = (was: Unknown | null, now: Unknown): Unknown => (was !== null && RANK[was] >= RANK[now] ? was : now);

interface Leg {
  readonly price: string;
  readonly slice: Slice;
}
type Walk = { readonly legs: readonly Leg[]; readonly part: Uncovered | null } | { readonly unknown: 'size' | 'overlap' };

function walk(p: VenuePosition, exits: readonly VenueOrder[], kind: 'stop' | 'target'): Walk {
  const size = dec(p.size);
  if (size === null || size <= ZERO) return { unknown: 'size' };
  const legs: { price: Scaled; priceText: string; size: Scaled; source: string }[] = [];
  for (const o of exits) {
    const price = dec(o.trigger?.price);
    const rests = dec(o.remaining);
    if (price === null || rests === null || rests <= ZERO) return { unknown: 'size' };
    legs.push({ price, priceText: o.trigger!.price, size: rests, source: o.trigger!.source });
  }
  const falling = (p.side === 'long') === (kind === 'stop');
  legs.sort((a, b) => (falling ? compare(b.price, a.price) : compare(a.price, b.price)));
  const resting = legs.reduce((all, l) => add(all, l.size), ZERO);
  if (resting > size && new Set(legs.map((l) => l.source)).size > 1) return { unknown: 'overlap' };
  let left = size;
  const out: Leg[] = [];
  for (const l of legs) {
    if (left <= ZERO) break;
    const closed = l.size < left ? l.size : left;
    out.push({ price: l.priceText, slice: { size: str(closed), before: str(sub(size, left)) } });
    left = sub(left, closed);
  }
  const part = left > ZERO ? { symbol: p.symbol, covers: str(sub(size, left)), of: str(size), rest: str(left) } : null;
  return { legs: out, part };
}

export function riskOf(
  positions: readonly VenuePosition[],
  orders: readonly VenueOrder[] | null,
  netAt: NetAt,
  whyUnknown?: WhyUnknown,
): RiskTotals {
  let open: Scaled | null = ZERO;
  let feesUnknown = false;
  const because: { open: Unknown | null; ifStops: Unknown | null; ifTargets: Unknown | null } = {
    open: null,
    ifStops: null,
    ifTargets: null,
  };
  const at = (p: VenuePosition, price: string, figure: keyof typeof because, slice?: Slice): Scaled | null => {
    const v = dec(netAt(p, price, slice));
    if (v === null) {
      feesUnknown = true;
      because[figure] = worse(because[figure], whyUnknown?.(p) ?? 'fees');
    }
    return v;
  };
  for (const p of positions) {
    const now = at(p, p.markPrice, 'open');
    open = open === null || now === null ? null : add(open, now);
  }
  const weakStops = { late: [] as string[], limit: [] as string[], unsure: [] as string[] };
  const exitsOf = (kind: 'stop' | 'target', figure: 'ifStops' | 'ifTargets') => {
    const none: string[] = [];
    const part: Uncovered[] = [];
    if (orders === null) {
      because[figure] = 'orders';
      return { total: null, none, part };
    }
    let total: Scaled | null = ZERO;
    for (const p of positions) {
      const waiting = orders.filter((o) => closes(o, p) && !!o.trigger && (kind === 'stop' ? isStop(o) : isTarget(o)));
      const mine = kind === 'stop' ? waiting.filter((o) => stopWorth(p, o) === 'counts') : waiting;
      if (mine.length === 0) {
        for (const worth of new Set(waiting.map((o) => stopWorth(p, o)))) if (worth !== 'counts') weakStops[worth].push(p.symbol);
        none.push(p.symbol);
        continue;
      }
      const w = walk(p, mine, kind);
      if ('unknown' in w) {
        because[figure] = worse(because[figure], w.unknown);
        total = null;
        continue;
      }
      if (w.part) part.push(w.part);
      for (const leg of w.legs) {
        const v = at(p, leg.price, figure, leg.slice);
        total = total === null || v === null ? null : add(total, v);
      }
    }
    return { total, none, part };
  };
  const stops = exitsOf('stop', 'ifStops');
  const targets = exitsOf('target', 'ifTargets');
  const anyTarget = orders !== null && targets.none.length < positions.length;
  return {
    open: open === null ? null : str(open),
    ifStops: stops.none.length > 0 || stops.total === null ? null : str(stops.total),
    ifTargets: !anyTarget || targets.total === null ? null : str(targets.total),
    noStop: stops.none,
    weakStops,
    noTarget: targets.none,
    stopsPart: stops.part,
    targetsPart: targets.part,
    feesUnknown,
    unknownBecause: because,
    count: positions.length,
  };
}

type RiskSizeRefusal =
  | { readonly reason: 'no_entry' | 'no_stop' | 'fee_unpublished' | Extract<Risked, { ok: false }>['reason'] }
  | { readonly reason: 'fee_unread' }
  | { readonly reason: 'stop_wrong_side'; readonly against: 'mark' | 'entry'; readonly price: string }
  | {
      readonly reason: 'below_minimum';
      readonly size: string;
      readonly minSize: string;
      readonly minNotional: string | null;
      readonly minLoss: string;
    };

export type RiskSize =
  { readonly ok: true; readonly size: string; readonly lossAtStop: string } | ({ readonly ok: false } & RiskSizeRefusal);

export interface RiskFees {
  readonly venueInBps: string | null;
  readonly venueOutBps: string | null;
  readonly builderBps: string | null;
  readonly venueUnread?: boolean;
}

/** What a stopped trade pays: into it the higher of the two fees, because it can fill either way, and out of it at market. */
export function riskFees(
  market: Pick<VenueMarket, 'makerFeeBps' | 'takerFeeBps'>,
  builderBps: string | null,
): Omit<RiskFees, 'venueUnread'> {
  const maker = market.makerFeeBps.known ? market.makerFeeBps.value : null;
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const higher = maker === null || taker === null ? null : num(maker) > num(taker) ? maker : taker;
  return { venueInBps: higher, venueOutBps: taker, builderBps };
}

const BPS = SCALE * 10_000n;

const feeAt = (price: Scaled, bps: Scaled): Scaled => div(mul(price, bps, 'ceil'), BPS, 'ceil');

const ceilLots = (value: Scaled, lot: Scaled): Scaled => {
  const lots = div(value, lot, 'ceil');
  const whole = lots / SCALE + (lots % SCALE === ZERO ? 0n : 1n);
  return whole * lot;
};

/** What one unit loses from this entry down to this stop, fees both ways, each rounded up. Null while a fee isn't known. */
function lossPerUnit(entry: Scaled, stop: Scaled, long: boolean, fees: RiskFees): Scaled | null {
  const [venueIn, venueOut, builder] = [dec(fees.venueInBps), dec(fees.venueOutBps), dec(fees.builderBps)];
  if (venueIn === null || venueOut === null || builder === null) return null;
  const distance = long ? sub(entry, stop) : sub(stop, entry);
  return add(add(distance, feeAt(entry, add(venueIn, builder))), feeAt(stop, add(venueOut, builder)));
}

/** What this size loses at the stop when it fills at this entry, rounded up. Null when a part of it isn't known. */
export function lossAtStop(input: { size: string; entry: string; stop: string; side: 'buy' | 'sell'; fees: RiskFees }): string | null {
  const [size, entry, stop] = [dec(input.size), dec(input.entry), dec(input.stop)];
  if (size === null || entry === null || stop === null) return null;
  const perUnit = lossPerUnit(entry, stop, input.side === 'buy', input.fees);
  return perUnit === null || perUnit <= ZERO ? null : str(mul(size, perUnit, 'ceil'));
}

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
  if (dec(input.fees.builderBps) === null) return { ok: false, reason: 'fee_unpublished' };
  const perUnit = lossPerUnit(entry, stop, long, input.fees);
  if (perUnit === null) return { ok: false, reason: input.fees.venueUnread ? 'fee_unread' : 'fee_unpublished' };
  const lots = div(div(risk, perUnit, 'floor'), lot, 'floor') / SCALE;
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

export interface PositionLine {
  readonly kind: 'entry' | 'stop' | 'target' | 'liquidation';
  readonly price: string;
  readonly result: string | null;
  readonly order?: VenueOrder;
}

export function positionLines(position: VenuePosition | undefined, orders: readonly VenueOrder[]): PositionLine[] {
  if (!position) return [];
  const lines: PositionLine[] = [{ kind: 'entry', price: position.entryPrice, result: position.unrealisedPnl }];
  const mine = orders.filter((o) => closes(o, position));
  const stopOrder = mine.find(isStop);
  const targetOrder = mine.find(isTarget);
  const stop = stopOrder?.trigger;
  const target = targetOrder?.trigger;
  const closing = (o: VenueOrder, price: string) => {
    const size = closableSize(o, position);
    return size === null ? null : str(resultAt({ ...position, size }, num(price)));
  };
  if (stop) lines.push({ kind: 'stop', price: stop.price, result: closing(stopOrder!, stop.price), order: stopOrder });
  if (target) lines.push({ kind: 'target', price: target.price, result: closing(targetOrder!, target.price), order: targetOrder });
  if (position.liquidationPrice.known) lines.push({ kind: 'liquidation', price: position.liquidationPrice.value, result: null });
  return lines;
}

export interface RestingLine {
  readonly price: string;
  readonly side: 'buy' | 'sell';
  readonly size: string;
}

const RESTING = new Set(['open', 'partially_filled']);

export function restingLines(symbol: string, orders: readonly VenueOrder[]): RestingLine[] {
  return orders
    .filter((o) => o.symbol === symbol && !o.trigger && RESTING.has(o.status) && num(o.remaining) > 0n)
    .map((o) => ({ price: o.price, side: o.side, size: o.remaining }));
}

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
