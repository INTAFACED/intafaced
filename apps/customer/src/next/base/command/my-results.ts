/**
 * "Win rate this month", "average win on eth", "profit factor": what somebody's own closed trades came to, in one line of the box. The sums are the ones that
 * Results shows (`base/trade-results.ts`), so both always say the same.
 */
import type { Dec, Live, Time } from '../../plug.ts';
import { withSetups } from '../trade-notes.ts';
import { closedIn, FEW, groupsOf, NO_SETUP, tradeResults, withRisk, type Period, type TradeResults } from '../trade-results.ts';
import { money, percent } from '../format.ts';
import { closedPart, closedSummary, marketNames, selectionAt, spanName } from '../closed-summary.ts';
import { periodOf, type Selection } from '../period.ts';
import { cmp } from '../dec.ts';
import { counted, riskSaid } from '../results-said.ts';
import { besideTheirs } from './looked-at.ts';
import type { Shelf } from './markets.ts';
import { room } from './deeds.ts';
import { val, type Seen } from './rows.ts';
import { cash } from './words.ts';

type Which = 'averageR' | 'winRate' | 'averageWin' | 'averageLoss' | 'average' | 'profitFactor' | 'payoff' | 'drawdown';
const WHAT: readonly (readonly [words: string, of: Which, name: string])[] = [
  ['win ?rate|hit ?rate|winning percentage|strike rate', 'winRate', 'Win rate'],
  ['(?:average|avg|mean) (?:win(?:ner|ning trade)?|profit|gain)', 'averageWin', 'Average win'],
  ['(?:average|avg|mean) (?:loss|loser|losing trade)', 'averageLoss', 'Average loss'],
  ['(?:average|avg|mean) r(?: multiple)?|r multiple', 'averageR', 'Average R'],
  ['(?:average|avg|mean) (?:trade|result)|expectancy|expected value', 'average', 'Average trade'],
  ['profit ?factor', 'profitFactor', 'Profit factor'],
  [
    'pay ?off(?: ratio)?|risk[ /]?(?:to )?reward(?: ratio)?|win ?loss ratio|win\\/loss(?: ratio)?',
    'payoff',
    'Average win for each dollar of the average loss',
  ],
  ['(?:max(?:imum)? |deepest |biggest )?draw ?down|deepest fall', 'drawdown', 'Max drawdown'],
];
const ASK = new RegExp(
  `^(?:(?:show(?: me)?|what(?:'s| is| was)?|how (?:high|big|good) is) )?(?:my |the )?(?:${WHAT.map(([w]) => `(${w})`).join('|')})(?: (.+))?$`,
);
/** The time, the coin and the side a question names. Null: there is a word in it that isn't known here, so the figure would be the one for another question. */
function cut(rest: string, names: Shelf, fallback: Period = 'All') {
  const { span, rest: left } = periodOf(rest.trim(), fallback),
    side = /\blongs?\b/.test(left) ? 'long' : /\bshorts?\b/.test(left) ? 'short' : null,
    words = left
      .replace(/\b(?:longs?|shorts?|trades?|on|for|in|of|my|the|with)\b/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    market = words[0] ? (names.calls.get(words[0])?.find((m) => m.kind !== 'spot') ?? null) : null,
    selection: Selection = { span, market: market?.id ?? null, side };
  if (words.length > 1 || (words.length && !market) || (side === 'long' && /\bshorts?\b/.test(left))) return null;
  return {
    selection,
    of: (now: Time) => selectionAt(selection, now),
    said: [span === 'All' ? 'so far' : spanName(span), market && `in ${market.base}`, side && `${side}s only`],
  };
}

const NOTES = /^(?:(?:show|open|see|find)(?: me)? )?(?:my |the |a )?(?:(?:trade |trading )?notes?|(?:trade |trading )?setups?)$/;
const SETUPS = /^(?:(?:show|see|find)(?: me)? )?(?:my |the )?(best|worst) setups?\b(.*)$|^(?:which|what)(?: of my)? setups?\b(.*)$/;
const EARN =
  /\b(?:is|are|was|were|do|does|did|has|have|me|most|more|least|earn(?:s|ed)?|makes?|made|works?|worked|wins?|won|loses?|lost|costs?|pays?|paid|best|worst|money|profit(?:s|able)?)\b/g;
const joined = new WeakMap<object, WeakMap<object, Live<unknown>>>();
/** An answer names one thing to wait for, and a setup's needs two: nothing else on the page may have asked for the notes yet. One for each feed, so it stays watched. */
function both(trades: Live<unknown>, notes: Live<unknown>): Live<unknown> {
  const beside = joined.get(trades) ?? new WeakMap<object, Live<unknown>>(),
    there = beside.get(notes);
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
  joined.set(trades, beside.set(notes, one));
  return one;
}
/** "Which setup earns money", "note": what the kinds of trade they named came to, the best one first. */
function mySetups(s: Seen, names: Shelf, t: string) {
  // The desk has a place of its own for the bare word, beside the chart: that opens, instead of an answer that leads away from it.
  if (s.host.says?.(t)) return null;
  const a = SETUPS.exec(t),
    asks = a?.[3]?.match(EARN)?.length || a?.[1],
    only = asks ? cut((a?.[2] ?? a?.[3] ?? '').replace(EARN, ' '), names) : NOTES.test(t) ? cut('', names) : null;
  if (!only) return null;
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
  const named = groupsOf(withSetups(closedIn(all, only.of(s.now())), noted), 'Setup').filter((one) => one.name !== NO_SETUP),
    bad = /\b(?:worst|least|loses?|lost|costs?)\b/.test(t),
    said = only.said.filter(Boolean).join(' '),
    one = bad ? named.at(-1) : named[0];
  if (!one) {
    const written = noted.of.size + noted.planned.size;
    return {
      title: written ? `${written} ${written === 1 ? 'note' : 'notes'}, no result for a setup ${said}` : 'No note yet',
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
      said,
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

type Breakdown = 'all' | 'market' | 'worst' | 'side' | 'costs' | 'winRate';
const breakdowns: readonly [RegExp, Breakdown][] = [
  [
    /^(?:what (?:do|did) i (?:earn|make money|profit) (?:by|from|on)|what (?:makes|made|earns|earned) me (?:money|the most)|where (?:do|did) i (?:make|earn) (?:my |the most )?money|how (?:am i doing|did i do) (?:at |with )?trading)$/,
    'all',
  ],
  [
    /^(?:(?:which|what) (?:coins?|markets?|pairs?) (?:costs?|cost|lost|loses?) me (?:money|(?:the )?most)|worst (?:coin|market|pair))$/,
    'worst',
  ],
  [
    /^(?:(?:which|what) (?:coins?|markets?|pairs?) (?:makes?|made|earns?|earned) me (?:money|(?:the )?most(?: money)?)|best (?:coin|market|pair)|(?:net )?(?:pnl|p&l|profit|results|performance) (?:by|per) (?:coin|market|pair)s?)$/,
    'market',
  ],
  [
    /^(?:(?:(?:am i|was i) better (?:at |on )?|(?:do|did) i make more (?:on )?)?(?:longs? (?:or|vs\.?|versus|against) shorts?|shorts? (?:or|vs\.?|versus|against) longs?)|(?:pnl|p&l|results|performance) by side)$/,
    'side',
  ],
  [
    /^(?:what (?:costs?|costing) me (?:the )?most|what (?:did|do) fees and funding cost(?: me)?|(?:trading |trade )?costs|fees (?:and|vs\.?|\+) funding|funding and fees)$/,
    'costs',
  ],
];
function breakdown(s: Seen, names: Shelf, text: string) {
  const { span, rest } = periodOf(text, '30d'),
    kind = breakdowns.find(([re]) => re.test(rest.trim()))?.[1];
  return kind ? describe(s, names, kind, { span, side: null, market: null }) : null;
}

function describe(s: Seen, names: Shelf, kind: Breakdown, selection: Selection) {
  const { plug } = s,
    who = plug.who.read(),
    feed = plug.money?.trades ?? plug.trades;
  if (!feed || plug.mode === 'watching' || who.is !== 'known' || who.value.as !== 'person') return null;
  const { untold, cut } = plug.money ?? {},
    list = untold ? both(feed, untold) : feed,
    from = cut ? both(list, cut) : list,
    more = [{ id: 'closed', title: 'View closed trades', do: room(s, 'activity', closedPart(selection)) }],
    called = marketNames(feed.read()),
    base = (m: string) => names.by.get(m)?.base ?? called(m),
    which = [spanName(selection.span), selection.market && base(selection.market), selection.side && `${selection.side}s only`]
      .filter(Boolean)
      .join(' · '),
    whose = besideTheirs(plug) ? 'Your own account · ' : '',
    summary = closedSummary(selection, s.now(), feed.read(), untold?.read(), cut?.read(), !!plug.money?.trades);
  if (summary.why !== undefined) return { title: summary.why, note: whose + which, from, more };
  const { r, markets, sides, costs, gap } = summary,
    count = counted(r.count, 'closed trade'),
    small = r.count < FEW,
    amount = (v: Dec) => `${cash(v, true)} USDC`,
    net = `Net PnL ${amount(r.total)}`,
    detail = [which, count, small ? 'Too few to compare' : null, gap].filter(Boolean).join(' · ');
  if (!r.count)
    return {
      title: gap ? 'No confirmed closed trades' : 'No closed trades',
      note: whose + [which, gap].filter(Boolean).join(' · '),
      from,
      more,
    };
  if (kind === 'winRate')
    return {
      title: titleOf(kind, r.winRate, r),
      note:
        whose + [`Win rate ${which}`, `${r.won} of ${r.count} won`, small ? 'Too few to compare' : null, gap].filter(Boolean).join(' · '),
      from,
      more,
      ...(r.winRate !== null ? { copy: r.winRate } : {}),
    };
  const sideLine = ['Long', 'Short']
    .map((name) => {
      const g = sides.find((x) => x.name === name);
      return g ? `${name} ${amount(g.results.total)} (${g.results.count})` : `No ${name.toLowerCase()}s`;
    })
    .join(' · ');
  const first = markets[0]!,
    last = markets.at(-1)!,
    ends = first === last ? [first] : kind === 'worst' ? [last, first] : [first, last],
    marketLine = ends
      .map((g) => {
        const ties = markets.filter((other) => cmp(other.results.total, g.results.total) === 0).length,
          rank = small || gap || first === last || ties > 1 ? '' : g === first ? 'Best ' : 'Worst ';
        return `${rank}${called(g.name)} ${amount(g.results.total)} (${g.results.count})`;
      })
      .join(' · '),
    costLine = costs
      ? [
          ['Fees', costs.fees],
          ['Funding', costs.funding],
        ]
          .sort((a, b) => cmp(a[1]!, b[1]!))
          .map(([label, v]) => `${label} ${amount(v!)}`)
          .join(' · ')
      : 'Fees and funding unavailable';
  const title = kind === 'side' ? sideLine : kind === 'costs' ? costLine : kind === 'all' ? net : marketLine,
    note = [
      detail,
      kind === 'all' || kind === 'costs' ? marketLine : net,
      kind === 'all' ? sideLine : null,
      kind === 'all' ? costLine : null,
    ]
      .filter(Boolean)
      .join(' · ');
  return { title: whose + title, note, from, more };
}

/** Null: something else was asked, or a word in it isn't known here. Then nothing is said, instead of the figure for another question. */
export function myResults(s: Seen, names: Shelf, t: string) {
  const a = ASK.exec(t);
  if (!a) return breakdown(s, names, t) ?? mySetups(s, names, t);
  const at = WHAT.findIndex((_, i) => a[i + 1] !== undefined),
    [, of, name] = WHAT[at]!;
  const only = cut(` ${a[WHAT.length + 1] ?? ''} `, names, of === 'winRate' ? '30d' : 'All');
  if (!only) return null;
  if (of === 'winRate') return describe(s, names, of, only.selection);
  const { plug } = s,
    feed = plug.money?.trades ?? plug.trades;
  if (!feed || val(plug.who.read())?.as !== 'person') return null;
  // What a trade risked is measured by a feed of its own. Without it nobody knows an R, and the average in dollars never stands in for it.
  const measured = of === 'averageR' ? plug.measured : undefined;
  if (of === 'averageR' && !measured) return null;
  const now = feed.read(),
    risks = measured?.read(),
    known = risks && val(risks),
    read = val(now),
    all = !measured ? read : read && known ? withRisk(read, known) : null,
    from = measured ? both(feed, measured) : feed,
    said = [name, ...only.said].filter(Boolean).join(' '),
    whose = besideTheirs(plug) ? 'Your own account · ' : '';
  // Every answer leads on: where none does, Home and the phone don't show it at all.
  const more = [{ id: 'past', title: 'See your closed trades', do: room(s, 'activity') }];
  if (!all)
    return { title: now.is === 'loading' || risks?.is === 'loading' ? 'Loading' : 'Not known right now', note: whose + said, from, more };
  const r = tradeResults(closedIn(all, only.of(s.now()))),
    v: Dec | null = r[of];
  if (!r.count) return { title: 'No closed trade', note: whose + said, from, more };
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
    from,
    more,
    ...(v === null ? {} : { copy: v }),
  };
}
function titleOf(of: Which, v: Dec | null, r: TradeResults): string {
  if (of === 'profitFactor' || of === 'payoff') return v === null ? (r.lost ? 'No winner yet' : 'No losing trade yet') : money(v);
  if (of === 'averageR') return v === null ? 'None of them had a stop to count from' : riskSaid(v);
  if (v === null) return of === 'averageWin' ? 'No winner yet' : 'No losing trade yet';
  return of === 'winRate' ? percent(v, { places: 0 }).replace(/^\+/, '') : `${cash(v, true)} USDC`;
}
