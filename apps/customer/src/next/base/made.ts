import type { Change, Dec, Known } from '../plug.ts';
import { abs, add, cmp, div, max, round, sign, sub } from './dec.ts';

/** Deposits and withdrawals only move money. Keep all four parts exact until the gain is shown or divided. */
export const exactGain = (c: Change): Dec => add(c.trading, c.coins, c.funding, c.fees);
/** What a span of time made, in cents: trades, coins, funding and fees together. What was added or taken out is no gain and no loss. */
export const madeBy = (c: Change): Dec => round(exactGain(c), 2, 'half-up');
/**
 * What a span of time made as a share of what was there: "0.05" is +5 %.
 * Positive deposits count in the base so putting money in never reads like a gain. Null when nothing positive was there.
 */
export function shareOf(c: Change): Dec | null {
  const had = add(c.from, max(c.deposits, '0'));
  return sign(had) > 0 ? div(exactGain(c), had, 'half-up') : null;
}
/**
 * A gain beside the sum it ends at. While it can't be counted again its last answer stays, and the sum beside it goes on: then it waits, because it would
 * say something else than every other room says of the same sum.
 */
export const madeUntil = (k: Known<Change>, sum: Dec | null | undefined): Change | null =>
  k.is === 'known' || (k.is === 'old' && sum && cmp(abs(sub(k.value.to, sum)), '0.01') < 0) ? k.value : null;
