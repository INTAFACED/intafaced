import { div, formatAmount, mul, type Amount } from '@intafaced/money-math';
import { HUNDRED, iso, need } from '../fx.js';
import type { EngineResult } from './run.js';

const DAY = 86_400_000;
/** How long each start is looked at, and how much later `later` begins. */
const DAYS = 30;
/** With fewer days than this almost every start would show the same month. */
const LEAST = 60;

/** What the same idea would have done for somebody who began on another day of the test. */
export interface Starts {
  readonly days: number;
  /** What the start money had come to at the end of the test for whoever began that many days later. */
  readonly later: string;
  /** On how many days somebody could have begun, and how often the money stood higher and lower that many days after. On the others nothing had traded. */
  readonly all: number;
  readonly up: number;
  readonly down: number;
  /** The start that had lost most by then, in percent of the start money. null: none had lost. */
  readonly worst: { readonly day: string; readonly percent: string } | null;
}

export interface StartsInput {
  readonly result: Pick<EngineResult, 'trades' | 'equity' | 'skipped' | 'ranOutAt'>;
  readonly start: Amount;
  readonly spanMs: number;
  /** Each trade is a share of the money, so what one makes goes into the next. Otherwise each is worth the same dollars. */
  readonly grows: boolean;
}

/**
 * Who begins on a day gets every trade that opens from then on, and none that was open already. The lab holds one trade at a time, so what they have at
 * a moment is what the test had then, against what it had before their first trade. One that is still open counts with its worth at that moment.
 *
 * null: too short, nothing traded, or an entry didn't happen: with other money it could have, so these trades don't say what another start would have got.
 */
export function startsOf({ result: { trades, equity, skipped, ranOutAt }, start, spanMs, grows }: StartsInput): Starts | null {
  const [first, last] = [equity[0], equity.at(-1)];
  if (!first || !last || !trades.length || skipped.length || ranOutAt !== null) return null;
  const from = first.t;
  const days = Math.floor((last.t + spanMs - from) / DAY);
  if (days < LEAST) return null;
  /** Before each trade, and after the last one. */
  const before: Amount[] = [start];
  for (const { net } of trades) before.push(need(before.at(-1)) + net);
  // Nobody can say what new money would have done from where there was none.
  if (before.some((one) => one <= 0n)) return null;

  const midnights = Array.from({ length: days + 1 }, (_, i) => from + i * DAY);
  /** The first trade that opens on each day or after it, and the money at the last close until then. A candle's `t` is its open. */
  const next: number[] = [];
  const there: Amount[] = [];
  let [trade, candle, money] = [0, 0, start];
  for (const t of midnights) {
    while (trade < trades.length && need(trades[trade]).entry.at < t) trade += 1;
    for (; candle < equity.length && need(equity[candle]).t + spanMs <= t; candle += 1) money = need(equity[candle]).money;
    next.push(trade);
    there.push(money);
  }
  /** What the start money has come to when the test has `now`, for whoever's first trade is number `one`. Rounded down. */
  const came = (one: number, now: Amount): Amount => {
    const had = need(before[one]);
    return grows ? div(mul(start, now, 'floor'), had, 'floor') : start + now - had;
  };
  let [up, down] = [0, 0];
  let worst: { day: number; made: Amount } | null = null;
  const all = days - DAYS + 1;
  for (let i = 0; i < all; i += 1) {
    const one = need(next[i]);
    // None of theirs had opened by then, whatever an older one did.
    if (one === need(next[i + DAYS])) continue;
    const made = came(one, need(there[i + DAYS])) - start;
    if (made > 0n) up += 1;
    if (made >= 0n) continue;
    down += 1;
    if (worst === null || made < worst.made) worst = { day: need(midnights[i]), made };
  }
  const late = need(next[DAYS]);
  return {
    days: DAYS,
    later: formatAmount(late === trades.length ? start : came(late, need(before.at(-1)))),
    all,
    up,
    down,
    worst: worst && { day: iso(worst.day), percent: formatAmount(div(mul(worst.made, HUNDRED), start)) },
  };
}
