import { div, mul } from '@intafaced/money-math';
import { add, dec, SCALE, str, sub, times, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../venue-api';

export interface RiskTotals {
  readonly open: string | null;
  readonly ifStops: string | null;
  readonly ifTargets: string | null;
  readonly noStop: readonly string[];
  readonly noTarget: readonly string[];
  readonly feesUnknown: boolean;
  readonly unknownBecause: { readonly open: Unknown | null; readonly ifStops: Unknown | null; readonly ifTargets: Unknown | null };
  readonly count: number;
}

const num = (value: string): Scaled => dec(value) ?? ZERO;

function closes(order: VenueOrder, p: VenuePosition): boolean {
  const against = p.side === 'long' ? 'sell' : 'buy';
  return order.symbol === p.symbol && order.side === against && order.reduceOnly && order.trigger?.state === 'waiting';
}

const isStop = (o: VenueOrder) => /stop/.test(o.trigger?.role ?? o.type);
const isTarget = (o: VenueOrder) => /take_profit|target/.test(o.trigger?.role ?? o.type);

function resultAt(p: VenuePosition, price: Scaled): Scaled {
  const move = sub(price, num(p.entryPrice));
  const made = times(move, num(p.size));
  return p.side === 'long' ? made : -made;
}

export type NetAt = (position: VenuePosition, price: string) => string | null;

export type Unknown = 'fees' | 'history';
export type WhyUnknown = (position: VenuePosition) => Unknown | null;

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
    if (stop?.trigger) {
      const v = at(p, stop.trigger.price, 'ifStops');
      ifStops = ifStops === null || v === null ? null : add(ifStops, v);
    } else noStop.push(p.symbol);
    if (target?.trigger) {
      anyTarget = true;
      const v = at(p, target.trigger.price, 'ifTargets');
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

const BPS = SCALE * 10_000n;

const feeAt = (price: Scaled, bps: Scaled): Scaled => div(mul(price, bps, 'ceil'), BPS, 'ceil');

const ceilLots = (value: Scaled, lot: Scaled): Scaled => {
  const lots = div(value, lot, 'ceil');
  const whole = lots / SCALE + (lots % SCALE === ZERO ? 0n : 1n);
  return whole * lot;
};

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
  if (stop) lines.push({ kind: 'stop', price: stop.price, result: str(resultAt(position, num(stop.price))), order: stopOrder });
  if (target) lines.push({ kind: 'target', price: target.price, result: str(resultAt(position, num(target.price))), order: targetOrder });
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
