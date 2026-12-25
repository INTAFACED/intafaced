import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { openingSize } from './margin-short';

export interface AskedOrder {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly reduceOnly: boolean;
  readonly size: string;
}
export interface AlreadyWaiting {
  readonly waiting: string;
  /** What is held this way, this order and what waits. Null while the positions aren't read. */
  readonly total: string | null;
  /** The orders by the ids they can be cancelled with. Null when one of them has none. */
  readonly ids: readonly string[] | null;
}

/** An order that opens and is still open: not reduce-only, and not a stop or target that waits for another order to fill. */
export const waitsToOpen = (order: VenueOrder): boolean =>
  (order.status === 'open' || order.status === 'partially_filled') &&
  !order.reduceOnly &&
  order.waitsForEntry !== true &&
  parseAmount(order.remaining) > 0n;
const grows = (order: VenueOrder, asked: AskedOrder): boolean =>
  order.symbol === asked.symbol && order.side === asked.side && waitsToOpen(order);

const positionIn = (asked: AskedOrder, positions: readonly VenuePosition[] | null) => positions?.find((one) => one.symbol === asked.symbol);

/** How much of this order adds to a position rather than closing one. */
export const opensOf = (asked: AskedOrder, positions: readonly VenuePosition[] | null): bigint =>
  openingSize({ ...asked, position: positionIn(asked, positions) }) ?? 0n;

/** Null when this order opens nothing, or when nothing else waits to open the same way. */
export function alreadyWaiting(
  asked: AskedOrder,
  openOrders: readonly VenueOrder[],
  positions: readonly VenuePosition[] | null,
): AlreadyWaiting | null {
  const opens = opensOf(asked, positions);
  const orders = openOrders.filter((order) => grows(order, asked));
  if (opens === 0n || orders.length === 0) return null;
  const position = positionIn(asked, positions);
  const held = position && (position.side === 'long') === (asked.side === 'buy') ? parseAmount(position.size) : 0n;
  const waiting = orders.reduce((sum, order) => sum + parseAmount(order.remaining), 0n);
  const ids = orders.flatMap((order) => order.venueClientOrderId ?? []);
  return {
    waiting: formatAmount(waiting),
    total: positions === null ? null : formatAmount(held + opens + waiting),
    ids: ids.length === orders.length ? ids : null,
  };
}
