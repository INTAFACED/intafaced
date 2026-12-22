import type { PlaceUserOrderIntent } from './user-venue.js';

type Leg = Pick<PlaceUserOrderIntent, 'symbol' | 'side' | 'type' | 'timeInForce' | 'reduceOnly'> & {
  readonly amount: unknown;
  readonly price: unknown;
  readonly trigger?: unknown;
  readonly parentClientOrderKey?: unknown;
};

/**
 * External: Two orders that turn one position round: a close that can only reduce, then an open of the same size on the same side. Both take what the
 * book offers now or end (IOC), so nothing rests, and the most that can be left is that one size on the other side.
 */
export function isReversal(orders: readonly Leg[]): boolean {
  const [close, open] = orders;
  if (!close || !open || orders.length !== 2) return false;
  const now = [close, open].every((leg) => leg.timeInForce === 'IOC' && !leg.trigger && !leg.parentClientOrderKey);
  return (
    now &&
    close.reduceOnly &&
    !open.reduceOnly &&
    close.symbol === open.symbol &&
    close.side === open.side &&
    close.type === open.type &&
    close.amount === open.amount &&
    close.price === open.price
  );
}
