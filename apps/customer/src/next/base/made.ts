import { clockTime } from '../../shared/time.ts';
import type { Change, Dec, Holding, Known, Missed } from '../plug.ts';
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
  return rate(exactGain(c), add(c.from, max(c.deposits, '0')));
}
function rate(made: Dec, before: Dec): Dec | null {
  return sign(before) > 0 ? div(made, before, 'half-up') : null;
}
/** A holding only earns the return of the coins still there, from the time they were bought. */
export const gainOf = (worth: Dec | null, made: Dec | null | undefined): Dec | null =>
  worth == null || made == null ? null : rate(made, sub(worth, made));
/** What a coin did in its day, for a share of it: of 48 cents a whole cent is two percent, so the cents that are shown would tell another move. */
export const dayGainOf = (h: Pick<Holding, 'day' | 'dayExact'>): Dec | null => h.dayExact ?? h.day ?? null;
/** It was bought within the last day, so what it did in its day is what it gained since then. */
export const boughtInADay = (h: Pick<Holding, 'bought'>): boolean => !!h.bought && h.bought.at > Date.now() - 86_400_000;
/**
 * What a coin gained since it was bought, as it stands on a screen. Bought within the day it is the gain that Home counts in its day, so it takes the same
 * cents: those come to the sum of the day, and can lie on the other side of the exact gain than its own rounding. Null: it isn't known when it was bought.
 */
export function boughtGain(h: Pick<Holding, 'bought' | 'day'>): Dec | null {
  if (!h.bought) return null;
  const { gain } = h.bought;
  return h.day && boughtInADay(h) && cmp(abs(sub(h.day, gain)), '0.01') < 0 ? h.day : gain;
}
/**
 * A gain beside the sum it ends at. While it can't be counted again its last answer stays, and the sum beside it goes on: then it waits, because it would
 * say something else than every other room says of the same sum. One that begins only after a trade of theirs waits too: it would say that nothing changed.
 */
export const madeUntil = (k: Known<Change>, sum: Dec | null | undefined): Change | null =>
  endsAt(k, sum) && !k.value.misses ? k.value : null;
const endsAt = (k: Known<Change>, sum: Dec | null | undefined): k is Extract<Known<Change>, { value: Change }> =>
  k.is === 'known' || (k.is === 'old' && !!sum && cmp(abs(sub(k.value.to, sum)), '0.01') < 0);

/** What stays out of it for good: the exchange's record of a new account began after a trade. Null: it holds every trade, or it may still catch up. */
export const missedIn = (c: Change | null | undefined): Missed | null => (c?.misses && c.misses !== true ? c.misses : null);
/** The same as `madeUntil`, and also one that begins later than its span. Only for a place that says so, with `sinceWords`. */
export const madeSince = (k: Known<Change>, sum: Dec | null | undefined): Change | null =>
  endsAt(k, sum) && (!k.value.misses || missedIn(k.value)?.from != null) ? k.value : null;
/** From when it is counted, in the place of "in 24h". Null: from where its span begins. */
export const sinceWords = (c: Change | null | undefined): string | null => {
  const from = missedIn(c)?.from;
  return from == null ? null : `since ${clockTime(from)}`;
};
/** What isn't in it, in one sentence. */
export const missedWords = ({ from, trade }: Missed): string =>
  trade !== null
    ? `Your first trade at ${clockTime(trade)} isn’t in this sum.`
    : from !== null
      ? `What trading made before ${clockTime(from)} isn’t in this sum.`
      : 'Not all of your trades are in this sum.';
export const plantFloat = (v: string) => Number(v);
