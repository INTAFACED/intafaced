/**
 * One-click trading: what one press on the ticket's key may send without its review. One plain limit order on a perpetual, worth $10,000 at most, and
 * nothing that only a review would say. The engine asks `alone` and `small` again about what it is about to send, and our service holds the same order
 * to the same two (`trade.instant_*`). Everything else opens its review, as it does while the switch is off.
 */
import type { Dec, Draft, Known, Preview, Quote } from '../plug.ts';
import { cmp, max, mul } from './dec.ts';

/** The largest order, in the market's own dollars. */
export const AT_ONCE_MOST: Dec = '10000';
/** So old a price may be, as in the review itself. */
const FRESH_MS = 15_000;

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
export const REVIEWED_INSTEAD: ReadonlySet<string> = new Set([
  REVIEW_FIRST.refused,
  'trade.instant_over_cap',
  'trade.instant_cap_unset',
  'trade.instant_cap_invalid',
  'trade.instant_limit_only',
  'trade.instant_worth_unknown',
]);

/** Why an order opens its review although the switch is on. `says`: the ticket or the review has something to say about it. */
export type ReviewedFor = 'market' | 'several' | 'loss' | 'stop' | 'target' | 'leverage' | 'price' | 'worth' | 'says';
export interface Pressed {
  readonly draft: Draft;
  readonly preview: Preview;
  /** The way it trades. Null: its position isn't known. */
  readonly side: 'buy' | 'sell' | null;
  readonly quote: Known<Pick<Quote, 'bid'>>;
  readonly now: number;
  /** The leverage or the margin of this market is set first. */
  readonly sets: boolean;
  /** It puts another trade or a bill in danger, or nobody can say that it doesn't. */
  readonly danger: boolean;
}
/** Null: one press sends it. */
export function reviewedFirst({ draft: d, preview: v, side, quote, now, sets, danger }: Pressed): ReviewedFor | null {
  if (d.do === 'ladder') return 'several';
  if (d.do !== 'open' && d.do !== 'close') return 'says';
  if (d.do === 'open') {
    if (d.size.in === 'risk') return 'loss';
    if (d.stop !== 'none') return 'stop';
    if (d.target !== 'none') return 'target';
    if (d.when !== undefined || typeof d.lasts === 'object') return 'several';
    if (v.cover?.taken) return 'stop';
  } else if (d.stopTo !== undefined || d.targetTo !== undefined || d.orders === 'cancel') return 'several';
  if (d.kind !== 'limit') return 'market';
  if (sets) return 'leverage';
  if (quote.is !== 'known' || now - quote.at > FRESH_MS) return 'price';
  if (danger || v.problems.length > 0 || v.removes?.length || v.effect === 'turns' || !v.size || !d.price || side === null) return 'says';
  if (side === 'sell' && quote.value.bid === null) return 'price';
  return small(side, v.size, d.price, quote.value.bid) ? null : 'worth';
}
