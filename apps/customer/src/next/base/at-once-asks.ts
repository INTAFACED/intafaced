/** What the screen asks before one press may send an order (`at-once.ts`). Everything else opens its review, as it does while the switch is off. */
import type { AtOnce, Dec, Draft, Known, Preview, Quote } from '../plug.ts';
import { REVIEW_FIRST, small } from './at-once.ts';
import { cmp, div, mul } from './dec.ts';

/** So old a price may be, as in the review itself. */
const FRESH_MS = 15_000;
export const REVIEWED_INSTEAD: ReadonlySet<string> = new Set([
  REVIEW_FIRST.refused,
  'trade.instant_over_cap',
  'trade.instant_cap_unset',
  'trade.instant_cap_invalid',
  'trade.instant_limit_only',
  'trade.instant_worth_unknown',
]);

/** Why an order opens its review although the switch is on. `says`: the ticket or the review has something to say about it. */
export type ReviewedFor = 'market' | 'several' | 'leverage' | 'price' | 'worth' | 'says' | 'checklist';
export interface Pressed {
  readonly draft: Draft;
  readonly preview: Preview;
  /** The way it trades. Null: its position isn't known. */
  readonly side: 'buy' | 'sell' | null;
  readonly quote: Known<Pick<Quote, 'bid' | 'ask'>>;
  readonly now: number;
  /** What they said yes to. */
  readonly yes: AtOnce;
  /** The leverage or the margin of this market is set first. */
  readonly sets: boolean;
}
/** So far past the best price a limit may stand and still go at one press. Further away it is more likely a slip than a hurry. */
const PAST = { buy: '1.01', sell: '0.99' } as const;
/** It trades at once instead of waiting. The line beside the key says so. */
export function crosses(side: 'buy' | 'sell' | null, price: Dec | undefined, { bid, ask }: Pick<Quote, 'bid' | 'ask'>): boolean {
  if (!price || side === null) return false;
  return side === 'buy' ? ask !== null && cmp(price, ask) >= 0 : bid !== null && cmp(price, bid) <= 0;
}
function near(side: 'buy' | 'sell', price: Dec, { bid, ask }: Pick<Quote, 'bid' | 'ask'>): boolean {
  return side === 'buy'
    ? ask !== null && cmp(price, mul(ask, PAST.buy, 'floor')) <= 0
    : bid !== null && cmp(price, mul(bid, PAST.sell, 'ceil')) >= 0;
}
/** Null: one press sends it. */
export function reviewedFirst({ draft: d, preview: v, side, quote, now, sets, yes }: Pressed): ReviewedFor | null {
  if (d.do === 'ladder') return 'several';
  if (d.do !== 'open' && d.do !== 'close') return 'says';
  if (d.do === 'open') {
    // Several targets, a stop that follows, a trigger and an end in time: each has more to say than the one line beside the key.
    if (d.when !== undefined || typeof d.lasts === 'object' || d.lasts === 'now or never' || d.trail || v.cover?.trail || d.targets)
      return 'several';
  } else if (d.stopTo !== undefined || d.targetTo !== undefined || d.orders === 'cancel') return 'several';
  if (d.kind !== 'limit' && !yes.market) return 'market';
  if (sets) return 'leverage';
  if (quote.is !== 'known' || now - quote.at > FRESH_MS) return 'price';
  const { value } = quote,
    /** At the market it is held to the worst price it may get, which goes out with it. */
    price = d.kind === 'market' ? v.worst : d.price;
  // Of all warnings only this one goes along: it trades at once, close to the price that stands in the book.
  const told = v.problems.filter(
    (one) =>
      !(
        d.do === 'open' &&
        d.kind === 'limit' &&
        one.field === 'price' &&
        one.weight === 'warns' &&
        side &&
        crosses(side, d.price, value) &&
        near(side, d.price!, value)
      ),
  );
  if (told.length > 0 || v.removes?.length || v.effect === 'turns' || v.impact?.status === 'danger' || !v.size || !price || side === null)
    return 'says';
  if (side === 'sell' && value.bid === null) return 'price';
  // The largest order is dollars. Where the market's list counts in another dollar coin, its price is in that coin.
  const { rate = '1' } = v;
  return rate !== null && small(side, v.size, price, value.bid, div(yes.most, rate, 'floor')) ? null : 'worth';
}
