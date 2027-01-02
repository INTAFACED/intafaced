/**
 * What was: the last trade, the best one of the month and what this week cost. The last one is there as soon as the fills of the last days are; the
 * other two only where the whole of that time was read.
 */
import { dec, SCALE, str, ZERO } from '../../../data/decimal';
import { dayDate, monthLong } from '../../../shared/time';
import type { Time, Trade } from '../../plug';
import type { Finding } from '../../plug/reading';
import type { Row } from '../money/activity';
import { coinOf } from '../orders/words';
import { feesIn, inCents } from '../rest/fees';
import { spanOf } from '../../base/when';
import type { Untold } from '../trades-of';
import { bySize, type Fact } from './facts';
import * as say from './words';

export interface Weeks {
  readonly facts: readonly Fact[];
  /** Trades that ended and that nobody can tell: one of them could have been the best. */
  readonly untold: readonly Untold[];
  readonly rows: readonly Row[];
  /** A list is missing that can hold a fee of something else than a trade. */
  readonly silent: boolean;
  /** Everything after this moment was read. */
  readonly from: Time;
}
/** The trade that ended last. Null: none did in this list, or one that nobody can tell ended after it. */
export function lastTrade(trades: readonly Trade[], untold: readonly Untold[], now: Time): Finding | null {
  const last = trades.reduce<Trade | null>((late, one) => (late && late.closedAt >= one.closedAt ? late : one), null);
  const result = last && dec(last.result);
  if (!last || result === null || untold.some((one) => one.at >= last.closedAt)) return null;
  const [then, today] = [new Date(last.closedAt).toDateString(), new Date(now)];
  const before = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString();
  const day = then === today.toDateString() ? 'today' : then === before ? 'yesterday' : dayDate(last.closedAt);
  return {
    id: 'last trade',
    words: say.lastWords({ coin: coinOf(last.market), side: last.side, result, day }),
    how: say.HOW.trade,
    figures: [{ name: 'It made', amount: last.result, in: 'USDC', market: last.market }],
    urgent: false,
    market: last.market,
    side: last.side,
    ask: 'my last trade',
    opens: { to: 'trade', id: last.id },
    press: say.PRESS.trade,
    trades: [last.id],
    sure: 'counted',
    at: last.closedAt,
    period: null,
  };
}

/** The best of two isn't a best one. */
const SOME = 4;
/** Less than this is nothing to tell somebody. */
const LEAST = SCALE * 5n;

/** Midnight here, on the first day of the month so many months from this one. */
const month = (now: Time, away: number): Time => new Date(new Date(now).getFullYear(), new Date(now).getMonth() + away, 1).getTime();
function bestTrade({ facts, untold, from }: Weeks, now: Time): Finding | null {
  for (const away of [0, -1]) {
    const [since, until] = [month(now, away), month(now, away + 1)];
    const ended = facts.filter((one) => one.to >= since && one.to < until);
    if (ended.length < SOME) continue;
    if (since < from || untold.some((one) => one.at >= since && one.at < until)) return null;
    const best = [...ended].sort(bySize).at(-1)!;
    if (best.result < SCALE) return null;
    // its noon is that same day in every time zone somebody can choose here
    const words = away === 0 ? 'this month' : `in ${monthLong(since + 12 * 3_600_000)}`;
    return {
      id: 'best trade',
      words: say.bestWords({ coin: best.coin, side: best.side, made: best.result, month: words }),
      how: say.HOW.trade,
      figures: [
        { name: 'It made', amount: str(best.result), in: 'USDC', market: best.market },
        { name: 'Before costs', amount: str(best.closed), in: 'USDC', market: best.market },
        { name: 'Fees', amount: str(-best.fees), in: 'USDC', market: best.market },
        { name: 'Funding', amount: str(best.result - best.closed + best.fees), in: 'USDC', market: best.market },
      ],
      urgent: false,
      market: best.market,
      side: best.side,
      ask: away === 0 ? 'best trade this month' : `best trade ${words}`.toLowerCase(),
      opens: { to: 'trade', id: best.id },
      press: say.PRESS.trade,
      trades: [best.id],
      sure: 'counted',
      at: best.to,
      period: words,
    };
  }
  return null;
}

/** The same lines and the same days as the search line adds up for "this week". */
function feesOfWeek({ rows, facts, from, silent }: Weeks, now: Time): Finding | null {
  const week = spanOf('this week', now);
  if (silent || !week || week === 'unknown' || week.from < from) return null;
  const paid = feesIn({ rows, since: week.from }).filter((one) => one.at < week.to);
  // a fee in a coin whose price then isn't known leaves no sum of them
  if (paid.some((one) => one.fee === null)) return null;
  const { fees: sum, lines } = inCents(paid);
  const fees = -(dec(sum) ?? ZERO);
  if (fees < LEAST) return null;
  const trades = facts
    .filter((one) => one.to >= week.from && one.to < week.to)
    .map((one) => one.id)
    .reverse();
  return {
    id: 'fees this week',
    words: say.feesWords({ fees }),
    how: say.HOW.week,
    figures: [
      { name: 'Fees', amount: sum, in: 'USDC' },
      ...lines.map((one) => ({ name: one.words, amount: one.amount, in: 'USDC' as const })),
    ],
    urgent: false,
    market: null,
    side: null,
    ask: 'what did i pay in fees this week',
    opens: { to: 'activity', trades, from: week.from, until: Math.min(now, week.to) },
    press: say.PRESS.fees,
    trades,
    sure: 'counted',
    at: null,
    period: week.words,
  };
}
export const foundLately = (weeks: Weeks, now: Time): Finding[] =>
  [bestTrade(weeks, now), feesOfWeek(weeks, now)].flatMap((one) => one ?? []);
