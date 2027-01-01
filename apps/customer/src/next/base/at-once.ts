/**
 * One-click trading: what one press may send without its review. One limit order on a perpetual, or one at the market for whoever said yes to that too, worth
 * their own largest order at most and never more than $10,000, with the stop and the target that stand beside it, and nothing that only a review would say.
 * The engine asks `small` again about what it is about to send, and our service holds the same order to the same largest (`trade.instant_*`). What the screen
 * asks before it offers the press stands in `at-once-asks.ts`.
 */
import type { AtOnce, Dec } from '../plug.ts';
import { cmp, max, min, mul, plain } from './dec.ts';

/** The largest order anybody can choose, in the market's own dollars. */
export const AT_ONCE_MOST: Dec = '10000';
/**
 * The most an order can be worth when it fills, rounded up: at its limit, or at the worst price one at the market may get. A buy never pays more than that. A sell is paid the bid where that is higher, so
 * without a bid nobody can say.
 */
export function worthAtMost(side: 'buy' | 'sell', size: Dec, price: Dec, bid: Dec | null): Dec | null {
  if (side === 'buy') return mul(size, price, 'ceil');
  return bid === null ? null : mul(size, max(price, bid), 'ceil');
}
export function small(side: 'buy' | 'sell', size: Dec, price: Dec, bid: Dec | null, most: Dec): boolean {
  const worth = worthAtMost(side, size, price, bid);
  return worth !== null && cmp(worth, '0') > 0 && cmp(worth, min(most, AT_ONCE_MOST)) <= 0;
}

const SAYS = /^limit( market)? (\d{1,5}(?:\.\d{1,2})?) ticket book chart$/;
/** What was agreed to, as the browser keeps it: another meaning or another largest order needs another yes, so it has another name. */
export const agreedAs = ({ market, most }: AtOnce): string => `limit${market ? ' market' : ''} ${plain(most)} ticket book chart`;
/** What it says. Null: that is no yes. */
export function agreedIn(kept: unknown): AtOnce | null {
  const [, market, most] = (typeof kept === 'string' && SAYS.exec(kept)) || [];
  return most && cmp(most, '0') > 0 && cmp(most, AT_ONCE_MOST) <= 0 ? { market: !!market, most } : null;
}

/** Nothing was sent, because this order isn't one to send at one press: its review opens. The first is the engine's own, the others are our service's. */
export const REVIEW_FIRST = { refused: 'next.review_first', words: 'This order needs its review first. Nothing was sent.' } as const;
