/**
 * One-click trading: what one press may send without its review. One limit order on a perpetual, worth $10,000 at most, with the stop and the target that
 * stand beside it, and nothing that only a review would say. The engine asks `alone` and `small` again about what it is about to send, and our service
 * holds the same order to the same two (`trade.instant_*`). What the screen asks before it offers the press stands in `at-once-asks.ts`.
 */
import type { Dec } from '../plug.ts';
import { cmp, max, mul } from './dec.ts';

/** The largest order, in the market's own dollars. */
export const AT_ONCE_MOST: Dec = '10000';
/**
 * The most a limit order can be worth when it fills, rounded up. A buy never pays more than its price. A sell is paid the bid where that is higher, so
 * without a bid nobody can say.
 */
export function worthAtMost(side: 'buy' | 'sell', size: Dec, price: Dec, bid: Dec | null): Dec | null {
  if (side === 'buy') return mul(size, price, 'ceil');
  return bid === null ? null : mul(size, max(price, bid), 'ceil');
}
export function small(side: 'buy' | 'sell', size: Dec, price: Dec, bid: Dec | null): boolean {
  const worth = worthAtMost(side, size, price, bid);
  return worth !== null && cmp(worth, '0') > 0 && cmp(worth, AT_ONCE_MOST) <= 0;
}

/** Nothing was sent, because this order isn't one to send at one press: its review opens. The first is the engine's own, the others are our service's. */
export const REVIEW_FIRST = { refused: 'next.review_first', words: 'This order needs its review first. Nothing was sent.' } as const;
