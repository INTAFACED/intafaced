import { dec, decOrNull, ratio, sub, type Scaled } from '../../../../data/decimal';
import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { lateStop, restingExits, samePrice } from './exit-figures';
import { lostStop } from './lost-stop';

export type StopState =
  | { readonly kind: 'unread' }
  | { readonly kind: 'none' }
  | { readonly kind: 'lost'; readonly stop: ProtectionView }
  | {
      readonly kind: 'set';
      readonly price: string;
      readonly others: number;
      /** What the stops that come before the liquidation cover, where that is less than all of it. */
      readonly part: { covers: string; of: string } | null;
      /** The liquidation price, where it comes before every stop: nothing closes this position in time. */
      readonly late: string | null;
    };

type Reads = {
  readonly protections: readonly ProtectionView[] | null;
  readonly fills: readonly VenueFill[] | null;
  readonly resting: readonly VenueOrder[] | null;
};

export function stopOf(position: VenuePosition, { protections, fills, resting }: Reads): StopState {
  const orders = resting === null ? [] : restingExits(position, resting, 'stop_loss');
  const closing = position.side === 'long' ? 'sell' : 'buy';
  const engine = (protections ?? []).filter(
    (p) => p.symbol === position.symbol && p.side === closing && p.role === 'stop_loss' && p.restsOn === 'engine' && p.status === 'armed',
  );
  const stops = [
    ...orders.map((o) => ({ price: o.trigger!.price, size: o.remaining })),
    ...engine.flatMap((p) => {
      const price = p.currentTrigger ?? p.triggerPrice;
      return price === null ? [] : [{ price, size: p.quantity }];
    }),
  ].filter((s, i, all) => all.findIndex((x) => samePrice(x.price, s.price) && x.size === s.size) === i);
  if (stops.length === 0) {
    if (resting === null || protections === null) return { kind: 'unread' };
    const lost = lostStop(position, protections, fills, resting);
    return lost ? { kind: 'lost', stop: lost } : { kind: 'none' };
  }
  const nearestFirst = [...stops].sort((a, b) => {
    const by = (dec(a.price) ?? 0n) - (dec(b.price) ?? 0n);
    const way = position.side === 'long' ? -by : by;
    return way < 0n ? -1 : way > 0n ? 1 : 0;
  });
  const { price } = nearestFirst[0]!;
  const others = stops.length - 1;
  if (position.liquidationPrice.known && lateStop(position, price))
    return { kind: 'set', price, others, part: null, late: position.liquidationPrice.value };
  const inTime = stops.filter((s) => !lateStop(position, s.price));
  return { kind: 'set', price, others, part: partCovered(position.size, inTime), late: null };
}

function partCovered(size: string, stops: readonly { size: string }[]): { covers: string; of: string } | null {
  const whole = dec(size);
  if (whole === null || whole <= 0n) return null;
  let covered: Scaled = 0n;
  for (const s of stops) {
    const one = dec(s.size);
    if (one === null || one <= 0n) return null;
    covered += one;
  }
  return covered < whole ? { covers: decOrNull(covered)!, of: size } : null;
}

export function liquidationDistance(position: Pick<VenuePosition, 'side' | 'markPrice' | 'liquidationPrice'>): string | null {
  if (!position.liquidationPrice.known) return null;
  const mark = dec(position.markPrice);
  const at = dec(position.liquidationPrice.value);
  if (mark === null || at === null || mark <= 0n) return null;
  return decOrNull(ratio(position.side === 'long' ? sub(mark, at) : sub(at, mark), mark));
}

const NEAR = dec('0.03')!;
const NO_LONGER_NEAR = dec('0.035')!;

export function nearLiquidation(position: Pick<VenuePosition, 'side' | 'markPrice' | 'liquidationPrice'>, wasNear: boolean): boolean {
  const left = dec(liquidationDistance(position));
  return left !== null && left <= (wasNear ? NO_LONGER_NEAR : NEAR);
}

export function urgencyOf(stop: StopState, near: boolean): string {
  if (near) return '0';
  if (stop.kind === 'lost') return '1';
  if (stop.kind === 'none' || (stop.kind === 'set' && stop.late !== null)) return '2';
  return stop.kind === 'set' && stop.part !== null ? '3' : '4';
}

export function inHeldOrder<Row>(rows: readonly Row[], keyOf: (row: Row) => string, keys: readonly string[]): readonly Row[] {
  const place = new Map(keys.map((key, i) => [key, i]));
  const at = (row: Row) => place.get(keyOf(row)) ?? keys.length;
  return [...rows].sort((a, b) => at(a) - at(b));
}

const LIVE_RANK: Partial<Record<string, number>> = { partially_filled: 0, open: 1, pending: 1 };
const liveRank = (status: string): number => LIVE_RANK[status] ?? 2;

export const liveFirst = <Row>(rows: readonly Row[], statusOf: (row: Row) => string): Row[] =>
  [...rows].sort((a, b) => liveRank(statusOf(a)) - liveRank(statusOf(b)));
