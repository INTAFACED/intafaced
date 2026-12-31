/** What the screen asks before one press may send an order (`at-once.ts`). Everything else opens its review, as it does while the switch is off. */
import type { Draft, Known, Preview, Quote } from '../plug.ts';
import { REVIEW_FIRST, small } from './at-once.ts';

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
export type ReviewedFor = 'market' | 'several' | 'leverage' | 'price' | 'worth' | 'says';
export interface Pressed {
  readonly draft: Draft;
  readonly preview: Preview;
  /** The way it trades. Null: its position isn't known. */
  readonly side: 'buy' | 'sell' | null;
  readonly quote: Known<Pick<Quote, 'bid'>>;
  readonly now: number;
  /** The leverage or the margin of this market is set first. */
  readonly sets: boolean;
}
/** Null: one press sends it. */
export function reviewedFirst({ draft: d, preview: v, side, quote, now, sets }: Pressed): ReviewedFor | null {
  if (d.do === 'ladder') return 'several';
  if (d.do !== 'open' && d.do !== 'close') return 'says';
  if (d.do === 'open') {
    // Several targets, a stop that follows, a trigger and an end in time: each has more to say than the one line beside the key.
    if (d.when !== undefined || typeof d.lasts === 'object' || d.lasts === 'now or never' || d.trail || v.cover?.trail || 'targets' in d)
      return 'several';
  } else if (d.stopTo !== undefined || d.targetTo !== undefined || d.orders === 'cancel') return 'several';
  if (d.kind !== 'limit') return 'market';
  if (sets) return 'leverage';
  if (quote.is !== 'known' || now - quote.at > FRESH_MS) return 'price';
  if (
    v.problems.length > 0 ||
    v.removes?.length ||
    v.effect === 'turns' ||
    v.impact?.status === 'danger' ||
    !v.size ||
    !d.price ||
    side === null
  )
    return 'says';
  if (side === 'sell' && quote.value.bid === null) return 'price';
  return small(side, v.size, d.price, quote.value.bid) ? null : 'worth';
}
