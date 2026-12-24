import type { VenueOrder } from '../../venue-api';
import { samePrice } from './exit-figures';
import { movesUnderWay } from './moves-under-way';

const ORDER_LIST_CATCHES_UP_MS = 10_000;

interface AcceptedMove {
  readonly from: string;
  readonly to: string;
  readonly at: number;
}
export const acceptedMoves = new Map<string, AcceptedMove>();

export function exitMoved(venueClientOrderId: string, from: string, to: string): void {
  acceptedMoves.set(venueClientOrderId.toLowerCase(), { from, to, at: Date.now() });
  movesUnderWay.gone(venueClientOrderId);
}

export function withAcceptedMoves(orders: readonly VenueOrder[]): readonly VenueOrder[] {
  if (acceptedMoves.size === 0) return orders;
  return orders.flatMap((order): VenueOrder[] => {
    const { trigger, venueClientOrderId } = order;
    const move = venueClientOrderId ? acceptedMoves.get(venueClientOrderId.toLowerCase()) : undefined;
    if (!trigger || !move || !samePrice(trigger.price, move.from) || Date.now() - move.at > ORDER_LIST_CATCHES_UP_MS) return [order];
    const replacedBy = orders.some(
      (o) =>
        o !== order &&
        o.symbol === order.symbol &&
        o.reduceOnly === order.reduceOnly &&
        o.trigger?.role === trigger.role &&
        samePrice(o.trigger.price, move.to),
    );
    return replacedBy ? [] : [{ ...order, trigger: { ...trigger, price: move.to } }];
  });
}

/** The stop that stands in a moved one's place, where the venue moves it by resting a new one first. */
export function movedOrder(venueClientOrderId: string, stops: readonly VenueOrder[]): VenueOrder | null {
  const move = acceptedMoves.get(venueClientOrderId.toLowerCase());
  return (move && stops.find((one) => !!one.venueClientOrderId && samePrice(one.trigger?.price, move.to))) ?? null;
}
