import { formatAmount, parseAmount } from '../../../../shared/money';
import { dec, isPositive, str, ZERO, type Scaled } from '../../../../data/decimal';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { guardsNow, samePrice } from './exit-figures';
import { closingSide } from './venue-protect-logic';

export interface StopLost {
  readonly position: VenuePosition;
  readonly covers: string | null;
}

export interface CancelTerms {
  readonly removesStop?: true;
}

export const samePosition = (was: VenuePosition | null, now: VenuePosition | null): boolean =>
  was === null ? now === null : now !== null && was.side === now.side && samePrice(was.size, now.size);

export const isStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder): boolean =>
  o.symbol === position.symbol && o.reduceOnly && o.side === closingSide(position.side) && o.trigger?.role === 'stop_loss' && guardsNow(o);

export const isEngineStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, p: ProtectionView): boolean =>
  p.restsOn === 'engine' &&
  p.status === 'armed' &&
  p.role === 'stop_loss' &&
  p.symbol === position.symbol &&
  p.side === closingSide(position.side);

type Held = Pick<VenuePosition, 'symbol' | 'side' | 'size'>;
export type HeldNow = Held | 'none' | 'unread';

export interface StopReads {
  readonly orders: readonly VenueOrder[] | null;
  readonly protections: readonly ProtectionView[] | null;
}

export interface StopHeld {
  readonly id: string;
  readonly price: string | null;
  readonly size: string;
}

export const stopsOn = (position: Pick<VenuePosition, 'symbol' | 'side'>, { orders, protections }: StopReads): readonly StopHeld[] => [
  ...(orders ?? [])
    .filter((o) => isStopOf(position, o))
    .map((o) => ({ id: o.venueClientOrderId?.toLowerCase() ?? '', price: o.trigger?.price ?? null, size: o.remaining })),
  ...(protections ?? [])
    .filter((p) => isEngineStopOf(position, p))
    .map((p) => ({ id: p.id.toLowerCase(), price: p.currentTrigger ?? p.triggerPrice, size: p.quantity })),
];

const least = (a: Scaled, b: Scaled): Scaled => (a < b ? a : b);

function told(position: Pick<VenuePosition, 'symbol' | 'side'>, reads: StopReads) {
  const stops = stopsOn(position, reads);
  const sizes = stops.map((stop) => dec(stop.size) ?? ZERO);
  return {
    count: stops.length,
    sum: sizes.reduce((sum, size) => sum + size, ZERO),
    complete: reads.orders !== null && reads.protections !== null && sizes.every((size) => size > ZERO),
  };
}

export type StopCover =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'flat' }
  | {
      readonly kind: 'held';
      readonly side: 'long' | 'short';
      readonly holds: string;
      readonly covers: string;
      readonly bare: string;
      readonly stops: number;
    };

export function coverNow(held: HeldNow, reads: StopReads): StopCover {
  if (held === 'none') return { kind: 'flat' };
  const holds = held === 'unread' ? null : dec(held.size);
  if (held === 'unread' || holds === null) return { kind: 'unknown' };
  if (holds <= ZERO) return { kind: 'flat' };
  const { count, sum, complete } = told(held, reads);
  if (sum < holds && !complete) return { kind: 'unknown' };
  const covers = least(sum, holds);
  return { kind: 'held', side: held.side, holds: str(holds), covers: str(covers), bare: str(holds - covers), stops: count };
}

export interface PlannedOrder {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly size: string;
  readonly reduceOnly: boolean;
  readonly withStop: boolean;
}

export type AfterFill =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'flat' }
  | {
      readonly kind: 'held';
      readonly side: 'long' | 'short';
      readonly holds: string;
      readonly already: string | null;
      readonly fresh: string | null;
      readonly bare: string | null;
    };

const signedSize = (held: HeldNow): Scaled | null => {
  if (held === 'none') return ZERO;
  const size = held === 'unread' ? null : dec(held.size);
  return held === 'unread' || size === null ? null : held.side === 'long' ? size : -size;
};

export function afterFill(order: PlannedOrder, held: HeldNow, reads: StopReads): AfterFill {
  const now = signedSize(held);
  const size = dec(order.size);
  if (now === null || size === null) return { kind: 'unknown' };
  const buys = order.side === 'buy';
  const against = buys ? now < ZERO : now > ZERO;
  const filled = !order.reduceOnly ? size : against ? least(size, now < ZERO ? -now : now) : ZERO;
  const then = buys ? now + filled : now - filled;
  if (then === ZERO) return { kind: 'flat' };
  const side = then > ZERO ? 'long' : 'short';
  const holds = then > ZERO ? then : -then;
  const { sum, complete } = told({ symbol: order.symbol, side }, reads);
  const already = least(sum, holds);
  const sends = order.withStop && !order.reduceOnly;
  const fresh = sends && (side === 'long') === buys ? least(size, holds) : ZERO;
  const covered = already + fresh;
  return {
    kind: 'held',
    side,
    holds: str(holds),
    already: complete || already === holds ? str(already) : null,
    fresh: sends ? str(fresh) : null,
    bare: covered >= holds ? str(ZERO) : complete ? str(holds - covered) : null,
  };
}

export interface SentOrder {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly filled: string;
  readonly was: HeldNow;
  readonly stop: { readonly price: string; readonly rested: string } | null;
  readonly asOf: string;
}

export function sentOrder(
  order: Pick<PlannedOrder, 'symbol' | 'side' | 'reduceOnly'>,
  answer: { readonly filled: string; readonly asOf: string; readonly rests: boolean },
  before: { readonly held: HeldNow; readonly reads: StopReads; readonly stop: string | null },
): SentOrder | null {
  if (!isPositive(answer.filled)) return null;
  const { symbol, side } = order;
  const { stop, held, reads } = before;
  const rested = () => restingAt({ symbol, side: side === 'buy' ? 'long' : 'short' }, stop!, reads);
  const sets = stop !== null && !order.reduceOnly && !answer.rests;
  return { symbol, side, filled: answer.filled, was: held, stop: sets ? { price: stop, rested: rested() } : null, asOf: answer.asOf };
}

const READS_CATCH_UP_MS = 10_000;

const restingAt = (position: Pick<VenuePosition, 'symbol' | 'side'>, price: string, reads: StopReads): string =>
  str(
    stopsOn(position, reads)
      .filter((stop) => samePrice(stop.price, price))
      .reduce((sum, stop) => sum + (dec(stop.size) ?? ZERO), ZERO),
  );

export function coverSince(
  sent: SentOrder,
  held: HeldNow,
  reads: StopReads,
  asOf: { readonly positions: string | null; readonly orders: string | null },
): StopCover | 'checking' {
  const newer = (at: string | null) => at !== null && Date.parse(at) - Date.parse(sent.asOf) > READS_CATCH_UP_MS;
  if (newer(asOf.positions) && newer(asOf.orders)) return coverNow(held, reads);
  const was = signedSize(sent.was);
  const now = signedSize(held);
  const filled = dec(sent.filled);
  if (was === null || now === null || filled === null || now !== (sent.side === 'buy' ? was + filled : was - filled)) return 'checking';
  if (sent.stop) {
    const entered = { symbol: sent.symbol, side: sent.side === 'buy' ? ('long' as const) : ('short' as const) };
    if (dec(restingAt(entered, sent.stop.price, reads))! < dec(sent.stop.rested)! + filled) return 'checking';
  }
  const cover = coverNow(held, reads);
  return cover.kind === 'unknown' ? 'checking' : cover;
}

interface Cover {
  readonly openOrders: readonly VenueOrder[];
  readonly protections?: readonly ProtectionView[];
  readonly leaving: ReadonlySet<string>;
}

function coverOf(position: VenuePosition, { openOrders, protections = [], leaving }: Cover) {
  const size = parseAmount(position.size);
  const stops = stopsOn(position, { orders: openOrders, protections }).map((stop) => ({ id: stop.id, size: parseAmount(stop.size) }));
  const covered = (some: typeof stops) =>
    least(
      some.reduce((total, stop) => total + stop.size, 0n),
      size,
    );
  return { size, before: covered(stops), after: covered(stops.filter((stop) => !leaving.has(stop.id))) };
}

export const stopLeft = (position: VenuePosition, cover: Cover): { readonly covers: string | null; readonly whole: boolean } => {
  const { size, after } = coverOf(position, cover);
  return { covers: after === 0n ? null : formatAmount(after), whole: after === size };
};

export function stopsLost({ positions, ...cover }: Cover & { readonly positions: readonly VenuePosition[] }): readonly StopLost[] {
  return positions.flatMap((position) => {
    const { size, before, after } = coverOf(position, cover);
    return size <= 0n || after >= before ? [] : [{ position, covers: after === 0n ? null : formatAmount(after) }];
  });
}
