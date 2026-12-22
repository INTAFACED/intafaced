import { dec, decOrNull, ratio, sub } from '../../../../data/decimal';
import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { lostStop } from './lost-stop';
import { coverNow, stopsOn, type StopReads } from './stop-cover';

export type StopState =
  | { readonly kind: 'unread' }
  | { readonly kind: 'none' }
  | { readonly kind: 'lost'; readonly stop: ProtectionView }
  | {
      readonly kind: 'set';
      readonly price: string;
      readonly others: number;
      readonly part: { covers: string; of: string } | 'unread' | null;
    };

type Reads = {
  readonly protections: readonly ProtectionView[] | null;
  readonly fills: readonly VenueFill[] | null;
  readonly resting: readonly VenueOrder[] | null;
};

export function stopOf(position: VenuePosition, { protections, fills, resting }: Reads): StopState {
  const reads = { orders: resting, protections };
  const stops = stopsOn(position, reads);
  if (stops.length === 0) {
    if (resting === null || protections === null) return { kind: 'unread' };
    const lost = lostStop(position, protections, fills, resting);
    return lost ? { kind: 'lost', stop: lost } : { kind: 'none' };
  }
  const [nearest] = stops
    .flatMap(({ price }) => (price === null ? [] : [price]))
    .sort((a, b) => {
      const by = (dec(a) ?? 0n) - (dec(b) ?? 0n);
      const way = position.side === 'long' ? -by : by;
      return way < 0n ? -1 : way > 0n ? 1 : 0;
    });
  if (nearest === undefined) return { kind: 'unread' };
  return { kind: 'set', price: nearest, others: stops.length - 1, part: partOf(position, reads) };
}

function partOf(position: VenuePosition, reads: StopReads): Extract<StopState, { kind: 'set' }>['part'] {
  const cover = coverNow(position, reads);
  if (cover.kind === 'unknown') return 'unread';
  return cover.kind === 'held' && cover.bare !== '0' ? { covers: cover.covers, of: position.size } : null;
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
  if (stop.kind === 'none') return '2';
  return stop.kind === 'set' && stop.part !== null && stop.part !== 'unread' ? '3' : '4';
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
