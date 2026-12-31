/**
 * "Win rate this month", "average win on eth", "profit factor": what somebody's own closed trades came to, in one line of the box. The sums are the ones that
 * Results shows (`base/trade-results.ts`), so both always say the same.
 */
import type { Dec, Live, Plug } from '../../plug.ts';
import { withSetups } from '../trade-notes.ts';
import {
  closedIn,
  FEW,
  groupsOf,
  NO_SETUP,
  periodSaid,
  periodStart,
  tradeResults,
  type Period,
  type TradeResults,
} from '../trade-results.ts';
import { money, percent } from '../format.ts';
import { besideTheirs } from './looked-at.ts';
import type { Shelf } from './markets.ts';
import { room } from './deeds.ts';
import { val, type Seen } from './rows.ts';
import { cash } from './words.ts';

type Which = 'winRate' | 'averageWin' | 'averageLoss' | 'average' | 'profitFactor' | 'payoff' | 'drawdown';
const WHAT: readonly (readonly [words: string, of: Which, name: string])[] = [
  ['win ?rate|hit ?rate|winning percentage|strike rate', 'winRate', 'Win rate'],
  ['(?:average|avg|mean) (?:win(?:ner|ning trade)?|profit|gain)', 'averageWin', 'Average win'],
  ['(?:average|avg|mean) (?:loss|loser|losing trade)', 'averageLoss', 'Average loss'],
  ['(?:average|avg|mean) (?:trade|result|r)|expectancy|expected value', 'average', 'Average trade'],
  ['profit ?factor', 'profitFactor', 'Profit factor'],
  [
    'pay ?off(?: ratio)?|risk[ /]?(?:to )?reward(?: ratio)?|win ?loss ratio|win\\/loss(?: ratio)?',
    'payoff',
    'Average win for each dollar of the average loss',
  ],
  ['(?:max(?:imum)? |deepest |biggest )?draw ?down', 'drawdown', 'Deepest fall'],
];
const ASK = new RegExp(
  `^(?:(?:show(?: me)?|what(?:'s| is| was)?|how (?:high|big|good) is) )?(?:my |the )?(?:${WHAT.map(([w]) => `(${w})`).join('|')})(?: (.+))?$`,
);
const WHEN: readonly (readonly [RegExp, Period])[] = [
  [/\btoday\b/, 'Today'],
  [/\b(?:this|the|last|past|a) week\b|\b(?:last |past |in )?7 ?d(?:ays)?\b/, '7d'],
  [/\bthis month\b/, 'This month'],
  [/\b(?:the|last|past|a) month\b|\b(?:last |past |in )?30 ?d(?:ays)?\b/, '30d'],
  [/\bthis year\b|\bytd\b/, 'This year'],
  [/\b(?:all[ -]time|ever|overall|in total|so far)\b/, 'All'],
];

const SETUPS =
  /^(?:(?:show|open|see|find)(?: me)? )?(?:my |the |a )?(?:(?:trade |trading )?notes?|(?:trade |trading )?setups?|(?:best|worst) setups?)$|^(?:which|what)(?: of my)? setups?\b.*\b(?:earns?|makes?|made|works?|wins?|loses?|lost|costs?|pays?|best|worst|money|profit(?:able)?)\b.*$/;
const joined = new WeakMap<object, Live<unknown>>();
/** An answer names one thing to wait for, and a setup's needs two: nothing else on the page may have asked for the notes yet. One for each feed, so it stays watched. */
function both(trades: Live<unknown>, notes: Live<unknown>): Live<unknown> {
  const there = joined.get(trades);
  if (there) return there;
  const one: Live<unknown> = {
    read: () => notes.read(),
    watch(on) {
      const [first, second] = [trades.watch(on), notes.watch(on)];
      return () => {
        first();
        second();
      };
    },
  };
  joined.set(trades, one);
  return one;
}
/** "Which setup earns money", "note": what the kinds of trade they named came to, the best one first. */
function mySetups(s: Seen, t: string) {
  // The desk has a place of its own for the bare word, beside the chart: that opens, instead of an answer that leads away from it.
  if (!SETUPS.test(t) || s.host.says?.(t)) return null;
  const { plug } = s,
    feed = plug.money?.trades ?? plug.trades;
  if (!feed || !plug.notes || val(plug.who.read())?.as !== 'person') return null;
  const [trades, notes] = [feed.read(), plug.notes.read.read()],
    [all, noted] = [val(trades), val(notes)],
    from = both(feed, plug.notes.read),
    whose = besideTheirs(plug) ? 'Your own account · ' : '',
    more = [{ id: 'past', title: 'See your trades and their notes', do: room(s, 'activity') }];
  if (!all || !noted) {
    const loading = trades.is === 'loading' || notes.is === 'loading';
    return { title: loading ? 'Loading' : 'Not known right now', note: `${whose}Your setups`, from, more };
  }
  const named = groupsOf(withSetups(all, noted), 'Setup').filter((one) => one.name !== NO_SETUP),
    bad = /\b(?:worst|loses?|lost|costs?)\b/.test(t),
    one = bad ? named.at(-1) : named[0];
  if (!one) {
    const written = noted.of.size + noted.planned.size;
    return {
      title: written ? `${written} ${written === 1 ? 'note' : 'notes'}, no result for a setup yet` : 'No note yet',
      note: `${whose}Write why you take a trade beside it, with a name such as Breakout`,
      from,
      more,
    };
  }
  const { total, won, count } = one.results,
    missing = val(plug.money?.untold?.read())?.length ?? 0;
  return {
    title: `${one.name}: ${cash(total, true)} USDC`,
    note: [
      whose + (named.length > 1 ? `Your ${bad ? 'worst' : 'best'} setup of ${named.length}` : 'Your only setup'),
      `${won} of ${count} won`,
      count < FEW ? 'too few trades to say much' : null,
      missing ? `${missing} more couldn’t be counted` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    from,
    more,
    copy: total,
  };
}

/** Null: something else was asked, or a word in it isn't known here. Then nothing is said, instead of the figure for another question. */
export function myResults(s: Seen, names: Shelf, t: string) {
  const a = ASK.exec(t);
  if (!a) return mySetups(s, t);
  const at = WHAT.findIndex((_, i) => a[i + 1] !== undefined),
    [, of, name] = WHAT[at]!;
  let left = ` ${a[WHAT.length + 1] ?? ''} `;
  const when = WHEN.find(([re]) => re.test(left));
  if (when) left = left.replace(when[0], ' ');
  const side = /\blongs?\b/.test(left) ? 'long' : /\bshorts?\b/.test(left) ? 'short' : null;
  const words = left
      .replace(/\b(?:longs?|shorts?|trades?|on|for|in|of|my|the|with)\b/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    market = words[0] ? (names.calls.get(words[0])?.find((m) => m.kind !== 'spot') ?? null) : null;
  if (words.length > 1 || (words.length && !market)) return null;
  const { plug } = s,
    feed = plug.money?.trades ?? plug.trades;
  if (!feed || val(plug.who.read())?.as !== 'person') return null;
  const now = feed.read(),
    all = val(now),
    period = when?.[1] ?? 'All',
    said = [name, periodSaid[period], market && `in ${market.base}`, side && `${side}s only`].filter(Boolean).join(' '),
    whose = besideTheirs(plug) ? 'Your own account · ' : '';
  // Every answer leads on: where none does, Home and the phone don't show it at all.
  const more = [{ id: 'past', title: 'See your closed trades', do: room(s, 'activity') }];
  if (!all) return { title: now.is === 'loading' ? 'Loading' : 'Not known right now', note: whose + said, from: feed, more };
  const r = tradeResults(closedIn(all, { from: periodStart(period, s.now()), market: market?.id ?? null, side })),
    v: Dec | null = r[of];
  if (!r.count) return { title: 'No closed trade', note: whose + said, from: feed, more };
  const missing = val(plug.money?.untold?.read())?.length ?? 0;
  return {
    title: titleOf(of, v, r),
    note: [
      whose + said,
      `${r.won} of ${r.count} won`,
      r.count < FEW ? 'too few trades to say much' : null,
      missing ? `${missing} more couldn’t be counted` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    from: feed,
    more,
    ...(v === null ? {} : { copy: v }),
  };
}
function titleOf(of: Which, v: Dec | null, r: TradeResults): string {
  if (of === 'profitFactor' || of === 'payoff') return v === null ? (r.lost ? 'No winner yet' : 'No losing trade yet') : money(v);
  if (v === null) return of === 'averageWin' ? 'No winner yet' : 'No losing trade yet';
  return of === 'winRate' ? percent(v, { places: 0 }).replace(/^\+/, '') : `${cash(v, true)} USDC`;
}
