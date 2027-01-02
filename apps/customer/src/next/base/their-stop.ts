import type { Dec, Quote, Side } from '../plug.ts';
import { cmp } from './dec.ts';

/**
 * The stop that an open trade has, for an order that adds to it. Null where the order can't have it: it waits at a price past that stop, so the stop closes
 * the trade before the order is met. Then the order gets one that is worked out from its own price. `at`: the price it waits for, null when it trades at once.
 */
export const stopFor = (theirs: Dec | null | undefined, side: Side, at: Dec | null | undefined): Dec | null =>
  theirs && at && cmp(theirs, at) !== (side === 'long' ? -1 : 1) ? null : (theirs ?? null);

/**
 * Where an order with a price of its own starts, which is what its stop is counted from and checked against: its own price while it waits, and the price now
 * where it would trade at once.
 */
export function startsAt(side: Side, limit: Dec, q: Pick<Quote, 'mark' | 'bid' | 'ask'> | null | undefined): Dec {
  if (!q) return limit;
  const way = side === 'long' ? 1 : -1,
    meets = (side === 'long' ? q.ask : q.bid) ?? q.mark;
  return cmp(limit, meets) * way >= 0 && cmp(limit, q.mark) * way > 0 ? q.mark : limit;
}

/** Whether an order of this side trades at once at its own price instead of waiting there. Not known without a quote, and then it isn't said to wait. */
export function tradesNow(side: Side, limit: Dec, q: Pick<Quote, 'mark' | 'bid' | 'ask'> | null | undefined): boolean | null {
  if (!q) return null;
  return cmp(limit, (side === 'long' ? q.ask : q.bid) ?? q.mark) * (side === 'long' ? 1 : -1) >= 0;
}
