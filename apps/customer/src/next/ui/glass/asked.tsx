/**
 * A question typed into the one line, answered from the person's own account: "why am i down", "what did i pay in fees this month", "how far to
 * liquidation". The engine answers with figures that stand on other screens too; here they are drawn, one under the other, and never guessed.
 */
import { ownedOf } from '../../base/owned-of.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { useCoinThere } from '../columns/beside.tsx';
import { useScheduledOrders } from '../../base/use-scheduled-orders.ts';
import { someRead } from '../../base/known.ts';
import { NY_CLOSE, dayIn, spanWords } from '../../base/day.ts';
import { borrowedNow } from '../../base/borrowed.ts';
import { offersToWait } from '../../base/command/breakout-words.ts';
import { marketsOf } from '../../base/command/rows.ts';
import { asksWatch, trails } from '../../base/command/newer-lines.ts';
import { lacking, overTime } from '../../base/command/over-time.ts';
import { lostThing } from '../../base/command/room-names.ts';
import { ordinary } from '../../base/command/ordinary.ts';
import { asksRealTrades } from '../../base/command/desk-things.ts';
import { severalTargets } from '../../base/command/several-targets.ts';
import { changesOrder, growsTrade } from '../../base/command/what-is-there.ts';
import { questionsOn } from '../../base/command/suggestion.ts';
import { soundsLikeQuestion } from '../../base/command/shared-words.ts';
import type { JSX } from 'react';
import type { AccountPicture } from '../../base/command/account-picture.ts';
import type { Row } from '../../base/command/index.ts';
import { heard as inEnglish } from '../../base/command/heard.ts';
import { asksHow, asksTradeCost, inOurWords, asksRealMoney, asksRealPrices } from '../../base/command/our-words.ts';
import {
  asksLeverage,
  asksNoPast,
  asksAdvice,
  asksPastWithdrawal,
  asksTaxes,
  asksToLeave,
  asksWhatLeaves,
  questionOf,
} from '../../base/command/question-words.ts';
import { WHAT_IF } from '../../base/command/typed.ts';
import { movedBy } from '../../base/command/moved-by.ts';
import { cmp, mul, neg, toPixel } from '../../base/dec.ts';
import { ageNow, useAge } from '../../base/prices.ts';
import { useAll, useLive, usePart } from '../../base/use-live.ts';
import type { Account, Change, Dec, Known, Live, MarketId, Plug } from '../../plug.ts';
import type { Away } from '../../plug/markets.ts';
import type { Gap } from '../../plug/money.ts';
import type { Told } from '../../plug/rest.ts';
import { asksSpend, spendLive } from '../../base/can-spend.ts';
import { asksWord, manual, manualSays } from '../../base/manual.ts';
import { asksSafe as namesSecurity } from '../../base/open-pages.ts';
import '../../base/manual-mark.css';
import { unreadHere } from '../columns/can-pay.ts';
import { SOME } from '../columns/state.tsx';
import { Face, Moved, Price, marketsBy, plain, seenOf, usePlug, useSomeRead } from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { Picture } from '../safe/picture.tsx';
import { baseOf, known, type Page } from '../columns/trail.ts';
import { gets } from '../columns/cents.ts';
import { became, changeOver, countedSince, isBefore, spanFrom, told } from './since.ts';
import { asksMissed, asksNext, asksSafe, dealNamed, formsOf, lastNamed, namedIn } from './stage-ask.ts';
import { ReadSum, readsTrading } from './read-told.tsx';
import { useKept } from '../columns/kept.ts';
import { notHere, notPaid, paidAsk, paidThen } from '../../base/paid-then.ts';
import { asksOpen, asksRisk, asksToWalk, notKnown, toldOf, wordIs } from './stage-told.ts';
import { Dated, whatIf } from './sums.tsx';

const ASKS =
  /^(why|what|whats|how|hows|where|which|when|who|whos|did|do|does|am|are|is|can|could|should|will|would|have|has|was|were|explain|my (worst|best)|(worst|best) (day|trade))\b|\?\s*$/i;
/** "Move everything to my wallet", "can you sell my worst coin": something to do. A figure in its place would hide the form that does it. */
const DOES =
  /^(?:(?:please|pls|hey|ok|(?:can|could|would|will) you|i(?: want| wanna| need|['’]?d like)(?: to)?|let['’]?s|help me(?: to)?)\s+)*(?:move|put|bring|take|transfer|wire|send|pay|withdraw|deposit|add|top up|buy|purchase|get|sell|dump|close|exit|long|short|go|set|cancel|undo|swap|convert|exchange|reduce|open)\b/i;
/** `known`: the line itself has understood it already, as a sum, a price or a deed. */
export type Asked = Told & {
  /** The coin or share it is about, when it is about one, and the market its price comes from. */ coin?: Page;
  market?: MarketId;
  symbol?: string;
  /** Where its one press leads. */ page?: readonly [string, Page];
  /** Where two were compared: the other one. */ also?: readonly [string, Page];
  /** The same for everybody. */ common?: boolean;
  /** What stands small under it, when it isn't the usual words. */ foot?: string;
  /** Its lines come by themselves while the account is being read. */ reads?: true;
  /** The account behind the sentence, drawn. */ picture?: AccountPicture;
  /** Its title is written to the last digit already. */ exact?: true;
  /** The page of the manual that says more. */ manual?: string;
};
/** What answers it isn't here yet: that it is being read, or that it didn't come and is asked for again. */
function comes(plug: Plug): Asked | null {
  const x = notHere(plug);
  return x && { ...NOTHING, title: x.title, lines: [], go: null, topic: { id: 'said', title: x.title, text: x.words, go: null }, foot: '' };
}
/** "What is btc": what the coin or the company is, and its own page. */
function whatIs(plug: Plug, t: string): Asked | null {
  const w =
    /^(?:what|who|how much)(?:\s+is|\s+are|['’]?s)\s+(?:the |a |an |my )?(?:price (?:of|for) )?([^?]{2,30}?)(?:\s+(?:worth|at|trading at|right now|now|today))*\s*\?*$/i
      .exec(t)?.[1]
      ?.toLowerCase();
  if (!w) return null;
  const same = (x: string): boolean => bare(x) === bare(w),
    all = plug.daily?.find(w, 4) ?? [],
    a = (
      all.find((f) => same(f.asset.symbol) || same(f.asset.name ?? '')) ??
      (bare(w).length > 2 ? all.find((f) => bare(f.asset.name ?? '').startsWith(bare(w))) : undefined)
    )?.asset;
  if (a && !a.about) return comes(plug);
  if (a?.about) {
    const name = a.name ?? a.symbol;
    return {
      title: name,
      lines: [],
      go: null,
      topic: { id: a.id, title: name, text: a.about, go: null },
      about: { kind: 'something else', id: null },
      coin: { k: 'coin', id: a.id },
      market: a.main,
      symbol: a.symbol,
    };
  }
  return null;
}
const bare = (x: string): string => x.toLowerCase().replace(/[^\p{L}\p{N}&]+/gu, '');
const NOTHING = { topic: null, about: { kind: 'something else', id: null } } as const;
const OWN = 'From your own account, as it is now.';
const SPANS = { '1D': 'in 24 hours', '1W': 'in 7 days', '1M': 'in 30 days' } as const;
const spanIn = (t: string): keyof typeof SPANS => (/\bmonth\b/i.test(t) ? '1M' : /\bweek\b/i.test(t) ? '1W' : '1D');
/** A time that only the engine can place, or a trade: it is asked about those. */
const LATER =
  /\b(trad\w+|funding|stops?|liquidat\w+|yesterday|last|ever|total|overall|all[- ]time|since|\d|(sun|mon|tues|wednes|thurs|fri|satur)day|weekend|ago|between|quarter|year|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
/** The time that a question is about when the answer is what changed in it: what was paid, or what they made. Null: it is another question. */
const feesIn = (plug: Plug, t: string): keyof typeof SPANS | null =>
  asksNoPast(t) || !/\b(fees?|commissions?)\b/i.test(t) || !/\b(did|have|paid|spent)\b/i.test(t) || LATER.test(t) || namedIn(plug, t).length
    ? null
    : /\b(today|24 hours)\b/i.test(t) || /\bweek\b/i.test(t)
      ? spanIn(t)
      : '1M';
const madeIn = (plug: Plug, t: string): keyof typeof SPANS | null =>
  !/^(why|how come|what happened)\b.*\b(i|my|me)\b.*\b(up|down|los(e|t|ing)|loss|red|green|gain\w*|made|making|less|more|drop\w*|fall\w*|fell|rose|rising|money|account|total|balance)\b|^how (am i doing|much (\w+ )?(did|have) i (make|made|lose|lost|gain\w*))\b|^(what['’]?s? (is )?)?(my )?(pnl|p&l|profits?|results?) (today|this (week|month))$|^am i (up|down|winning|losing|making|in (profit|the (red|green)))\b/i.test(
    t,
  ) ||
  /\bfees?\b/i.test(t) ||
  asksNoPast(t) ||
  LATER.test(t) ||
  namedIn(plug, t).length
    ? null
    : spanIn(t);
/** What is told from the trades that ended, also when nobody says "my". */
const PAST = /\b(trades?|traded|win ?rate|won|lost|(?:best|worst|biggest|greatest) (?:\w+ )?(?:day|week|month)|what happened)\b/i;
/** A forced close, what stands between them and it, or what a move would cost. */
const EXPOSED = /\b(if|leverage|liquidat\w*|liq|margin call|wiped|stops?|stopped|protect\w*|auto[- ]?(?:sells?|closes?))\b/i;
/** An open trade by what it makes, which changes with every reading of it. */
const OPEN = /\b(trades?|positions?|pnl|p&l)\b/i;
const NEVER: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
/**
 * Listens to that time for as long as the question stands there, and says how far its reading is. What nobody listens to is never read: asked for the
 * month while the page shows a day, the answer stayed "Reading your account…" for good.
 */
export function useAskedTime(plug: Plug, text: string): object {
  // Nothing typed is no question, and it stands on Home from the first picture: none of the ways to ask is looked for in it.
  const t = text.trim() && inOurWords(inEnglish(text)).trim(),
    made = t ? madeIn(plug, t) : null,
    paid = t && !made ? feesIn(plug, t) : null;
  // Since when they were away. Null: they weren't. Undefined: it is another question.
  const gone = useLive<Away | null>((t && asksMissed(t) && plug.daily?.away) || NEVER),
    left = t && asksMissed(t) ? (known(gone)?.since ?? null) : undefined;
  // A summary and its eventual verdict are both 'known'. The command list needs the snapshot to notice the change.
  const source = made
    ? plug.change(made, 'everything')
    : paid
      ? feesOver(plug, paid)
      : left !== undefined
        ? changeOver(plug, left === null ? '1D' : spanFrom(left), left)
        : asksSpend(t)
          ? spendLive(plug)
          : asksToWalk(t)
            ? (plug.walkAway ?? plug.leaving)
            : /\bif\b/i.test(t)
              ? plug.money?.gaps
              : asksTaxes(t)
                ? plug.money?.years
                : /\balerts?\b/i.test(t)
                  ? plug.daily?.alerts
                  : /\borders?\b/i.test(t)
                    ? plug.orders
                    : undefined;
  // A stop, a missing wallet or a fresh position can arrive without changing the search results.
  const time = useLive<unknown>(source ?? NEVER),
    comes = asksNext(t),
    open = asksOpen(t),
    schedules = comes || open || /\borders?\b/i.test(t),
    scheduled = useScheduledOrders(schedules ? plug : undefined),
    // An answer about what can hurt them that stays open hears at once that its sources can't be read any more.
    risk = asksRisk(t) || asksSafe(t) || asksToWalk(t) || EXPOSED.test(t) || comes,
    last = lastNamed(plug, t) !== null,
    deal = dealNamed(plug, t),
    deals = useAll(deal?.lists ?? [], deal?.key ?? ''),
    cut = useLive<unknown>((deal && plug.money?.cut) || NEVER),
    trade = useLive<unknown>(risk || last || open || OPEN.test(t) ? plug.positions : NEVER),
    /** An idea can hold a trade too. What nobody listens to is never read, and then "none" couldn't be said. */ goes = useLive<unknown>(
      risk || OPEN.test(t) || open || /\bfunding\b/i.test(t) ? (plug.also ?? NEVER) : NEVER,
    ),
    stops = useLive<unknown>(risk ? (plug.owned ?? NEVER) : NEVER),
    holdings = useLive<unknown>(risk ? plug.holdings : NEVER),
    risks = useLive<unknown>(risk ? (plug.dangers ?? NEVER) : NEVER),
    needsMe = asksSafe(t),
    safe = useLive<unknown>((needsMe && plug.safeMoney?.status) || NEVER),
    gaps = useLive<unknown>(risk ? (plug.money?.gaps ?? NEVER) : NEVER),
    markets = useLive<unknown>(risk ? plug.markets : NEVER),
    /** What somebody has is told with the places that weren't read, so the answer changes as soon as one of them answers or falls silent. */ mine =
      /\b(i|my|mine)\b/i.test(t),
    unread = usePart<readonly Gap[], string>(mine ? (plug.money?.gaps ?? NEVER) : NEVER, (all) => all.map((g) => g.id).join());
  // What may leave is told from these, and an amount of before may not stand there as if it were of now.
  const leaves = asksToLeave(t),
    may = useLive<unknown>((leaves && plug.money?.mayLeave) || NEVER),
    lies = useLive<unknown>((leaves && plug.money?.places) || NEVER),
    held = useLive<unknown>(leaves || asksLeverage(t) ? plug.account : NEVER);
  // What comes next can also be an order, an alert or a transfer, and how near each is follows its price.
  const orders = useLive<unknown>(open || risk ? plug.orders : NEVER),
    quotes = useLive<unknown>(comes ? plug.quotes : NEVER),
    alerts = useLive<unknown>((comes && plug.daily?.alerts) || NEVER),
    moves = useLive<unknown>(((comes || needsMe) && plug.money?.moves) || NEVER),
    // An order that gets ready, is reviewed or let pass, or gets its answer while the question stands there: what needs them is another one then.
    waiting = useLive<unknown>(((comes || needsMe) && plug.waits) || NEVER),
    unheard = useLive<unknown>(needsMe ? plug.holds : NEVER),
    heard = useLive<unknown>((needsMe && plug.became) || NEVER),
    wallet = useLive<unknown>(((comes || needsMe) && plug.fromWallet?.items) || NEVER);
  // What a trade costs is told from the exchange's own rates, which are read only once somebody asks.
  const costs = asksTradeCost(t) || /\b(fees?|costs?|charge)\b/i.test(t),
    rates = useLive<unknown>((costs && plug.previewChanges) || NEVER),
    traded = useLive<unknown>((costs && plug.daily?.asset('BTC')) || NEVER),
    ways = useLive<unknown>((costs && plug.money?.ways) || NEVER);
  // Its own reading can stand still while the sum it has to end at moves on.
  const before = usePart(
    made ? seenOf(plug).account : NEVER,
    (a: Account) => !!made && isBefore(plug.change(made, 'everything').read(), a.everything),
  );
  // What was paid is told from these two, and nothing here reads them otherwise: "fees this week" would wait for good.
  const pays = !!plug.rest && (paidAsk(t) !== null || (/\b(fees?|funding)\b/i.test(t) && /\b(i|my|we|our)\b/i.test(t))),
    paidFor = useLive<unknown>((pays && plug.rest?.paid) || NEVER),
    events = useLive<unknown>(pays ? plug.events : NEVER);
  // What they made is told from everything booked so far, and only Activity reads that otherwise: "how much did I make on BTC" waited for good.
  const past = mine || PAST.test(t),
    by = past ? /\b(?:best|worst|biggest|greatest)\b.*\b(week|month)\b/i.exec(t)?.[1]?.toLowerCase() : undefined,
    booked = useLive<unknown>((past && plug.money?.days?.('ALL')) || NEVER),
    whole = useLive<unknown>((by && plug.money?.days?.('ALL', by as 'week' | 'month')) || NEVER);
  // What the account answers with comes after the page: whoever asked before that hears when it is here.
  const here = useLive<unknown>((t && plug.rest?.answers) || NEVER),
    waits = !!plug.rest?.answers && here.is !== 'known';
  // An answer with a price in it says of when that is, and has to hear of it although nothing arrives any more.
  const aged = useAge((t && plug.quotes) || NEVER)?.say;
  const all = [
    here,
    time,
    scheduled,
    trade,
    goes,
    stops,
    holdings,
    risks,
    safe,
    gaps,
    markets,
    unread,
    paidFor,
    events,
    booked,
    whole,
    before,
    deals,
    cut,
  ];
  return useKept(
    [...all, orders, quotes, alerts, moves, waiting, unheard, heard, wallet, rates, traded, ways, may, lies, held, aged],
    () => (schedules || aged || waits || leaves || costs || risk || last || deal || needsMe || mine || pays || past ? {} : time),
  );
}
/** "Fees this week", without a word of asking: the account's own answer, or why there is none now. */
function shortly(plug: Plug, t: string): Asked | null {
  const x = paidThen(plug, t);
  if (!x) return null;
  return x.told ? { ...x.told, foot: OWN } : unpaid(x);
}
/** What was paid can't be said, and why. */
const unpaid = ({ title, words }: { title: string; words: readonly string[] }): Asked => ({
  ...NOTHING,
  title,
  lines: [],
  go: null,
  page: ['Open Activity', { k: 'activity' }],
  topic: { id: 'said', title, text: words, go: null },
  foot: OWN,
});
/** What everything cost in that time. Where an engine doesn't tell it alone, it comes with what changed. */
const feesOver = (plug: Plug, span: keyof typeof SPANS): Live<Dec | Change> => plug.fees?.(span) ?? plug.change(span, 'everything');
/** What changed can't be said, and why. */
function unsaid(span: keyof typeof SPANS, now: Known<unknown>, without: string | null = null): Asked {
  const title =
      now.is === 'loading'
        ? 'Reading your account…'
        : now.is !== 'unknown' && !without
          ? `Checking what changed ${SPANS[span]}…`
          : `What changed ${SPANS[span]} isn’t known`,
    text = now.is === 'unknown' ? [now.why] : without ? [without] : [];
  return {
    ...NOTHING,
    title,
    lines: [],
    go: null,
    page: ['Open what you own', { k: 'worth' }],
    topic: { id: 'said', title, text, go: null },
    foot: OWN,
  };
}
/** "How much did I pay in fees": what everything cost, where the engine has no trade of theirs to add up. */
function paidFees(plug: Plug, t: string): Asked | null {
  const span = feesIn(plug, t);
  if (!span) return null;
  const read = feesOver(plug, span).read(),
    now = known(read);
  if (now === null) return unsaid(span, read);
  const paid = typeof now === 'string' ? now : now.fees;
  const fees = toPixel(paid);
  return {
    ...NOTHING,
    title: !fees
      ? `You paid no fees ${SPANS[span]}`
      : Math.abs(fees) < 0.005
        ? `You paid less than a cent in fees ${SPANS[span]}`
        : `You ${fees > 0 ? 'got back' : 'paid'} ${cash(paid.replace(/^-/, ''))} in fees ${SPANS[span]}`,
    lines: [],
    go: null,
    page: ['Open Activity', { k: 'activity' }],
    foot: OWN,
  };
}
/** "Why am I down today": everything they have, coins first, by the same sum that Home shows. A word about trades or fees asks the engine instead. */
function whyMoved(plug: Plug, t: string): Asked | null {
  const span = madeIn(plug, t);
  if (!span) return null;
  const b = became(plug, span, null),
    { since, without } = countedSince(plug, span, null);
  if (!b) return unsaid(span, plug.change(span, 'everything').read(), without);
  const x = told(b, 4),
    when = since ?? SPANS[span],
    line = (words: string, v: Dec) => ({ words, text: cash(v, true), good: Number(v) >= 0 });
  return {
    ...NOTHING,
    title:
      Number(b.made) === 0
        ? `You made and lost ${b.still ? 'nothing' : 'less than a cent'} ${when}`
        : `You are ${b.made.startsWith('-') ? 'down' : 'up'} ${cash(b.made.replace('-', ''))} ${when}`,
    go: null,
    foot: without ? `${without} ${OWN}` : OWN,
    page: ['Open what you own', { k: 'worth' }],
    lines: [
      ...x.each.map((c) => line(c.name, c.made)),
      ...(x.more > 0 || Number(x.rest) ? [line(x.name, x.rest)] : []),
      ...(Number(b.trades) ? [line('Your trades and other fees', b.trades)] : []),
    ],
  };
}
/** "Which coin rose most today", of all that trade enough, or only of theirs. */
function whichMoved(plug: Plug, t: string): Asked | null {
  const whole = movedBy(t, true),
    far = whole ?? movedBy(t),
    m =
      /^(?:which|what|whats|what['’]s|show(?: me)?|the|top|best|worst|biggest|strongest|weakest|hot(?:test)?|today['’]?s|my)?\b.*?\b(rose|risen|rising|rises|up|gain\w*|won|winn\w*|best|top|strongest|hot\w*|pump\w*|fell|fallen|falling|falls|down|los\w+|worst|weakest|drop\w*|dump\w*|mov\w+)\b/i
        .exec(t)?.[1]
        ?.toLowerCase();
  if (
    !m ||
    (!whole &&
      (!/\b(coins?|crypto\w*|tokens?|shares?|stocks?|markets?|compan\w+|ind(?:ex|ices|exes)|metals?|commodit\w+|currenc\w+|everything|most|today|biggest|gainers?|losers?|winners?|movers?|hot|pump\w*|dump\w*)\b/i.test(
        t,
      ) ||
        /\b(i|my trades?|me|trades?|positions?|days?)\b(?!.*\bown\b)/i.test(t))) ||
    namedIn(plug, t).length
  )
    return null;
  const way = far
      ? far.way
      : /^(fell|fall|down|los|worst|weak|drop|dump)/.test(m) || /\b(losers?|worst|fell|dropped|down)\b/i.test(t)
        ? -1
        : /^mov|\bmovers?\b/i.test(/\bmovers?\b/i.test(t) ? 'mov' : m)
          ? 0
          : 1,
    rows = known(plug.daily?.board?.read())?.rows,
    all = known(plug.daily?.assets?.read()) ?? [];
  if (!rows) return null;
  const mine = /\b(mine|own|my)\b/i.test(t) ? new Set(someRead(plug.holdings.read()).map((h) => h.asset)) : null,
    /** With a place unread, one of theirs that did more could lie there. */ part = !!mine && unreadHere(plug).length > 0,
    span = /\bmonth\b/i.test(t) ? 'month' : /\bweek\b/i.test(t) ? 'week' : 'day',
    only = /\b(coins?|crypto\w*|tokens?)\b/i.test(t)
      ? 'crypto'
      : /\b(shares?|stocks?|compan\w+)\b/i.test(t)
        ? 'stock'
        : /\bind(ex|ices|exes)\b/i.test(t)
          ? 'index'
          : /\bmetals?\b/i.test(t)
            ? 'metal'
            : /\bcommodit/i.test(t)
              ? 'commodity'
              : /\bcurrenc/i.test(t)
                ? 'currency'
                : null;
  const pool = all
      .flatMap((a) => {
        const { move: v, closed } = span === 'day' ? dayIn(rows[a.id]) : { move: rows[a.id]?.[span], closed: null };
        return v &&
          (mine ? mine.has(a.symbol) : rows[a.id]!.counts) &&
          (!only || a.group === only) &&
          !/ - /.test(a.name ?? '') &&
          !(only === 'stock' && /\b\d(\.\d)?x\b/i.test(a.name ?? ''))
          ? [
              {
                a,
                v: Number(v),
                closed,
                enough: !far || cmp(far.way < 0 ? neg(v) : v, mul(far.than, '0.01', 'floor')) >= (far.more ? 1 : 0),
              },
            ]
          : [];
      })
      .sort((x, y) => (way ? (y.v - x.v) * way : Math.abs(y.v) - Math.abs(x.v))),
    right = pool.filter((x) => (!way || x.v * way > 0) && x.enough),
    none = !right.length,
    list = (none ? pool : right).slice(0, 6),
    first = list[0];
  if (!first) return null;
  /** These moves are of the same prices, so they are as old as those. */
  const old = ageNow(plug.quotes);
  const name = (a: { name: string | null; symbol: string }): string => a.name ?? a.symbol,
    // Shares count from New York's close and all else 24 hours, so a list with both says neither above them.
    when = span !== 'day' ? `in a ${span}` : list.every((x) => x.closed === first.closed) ? spanWords(first.closed) : 'today';
  return {
    ...NOTHING,
    title: none
      ? `Nothing ${part ? 'that could be read ' : mine ? 'of yours ' : ''}${way < 0 ? 'fell' : 'rose'} ${far ? `${far.more ? 'more than' : 'at least'} ${far.than}% ` : ''}${when}`
      : `${name(first.a)} ${way < 0 ? 'fell' : way ? 'rose' : 'moved'} most ${when}${part ? ', of what could be read' : mine ? ', of what you own' : ''}`,
    go: null,
    page: [`Open ${name(first.a)}`, { k: 'coin', id: first.a.id }],
    common: !mine,
    ...(old === null ? {} : { foot: old }),
    lines: list.map((x) => ({
      words: name(x.a),
      text: `${pct(String(x.v), 2)}${x.closed === null || when !== 'today' ? '' : ` ${NY_CLOSE}`}`,
      good: x.v > 0,
    })),
  };
}
/** "Use my trades" brings an account here, and asks nothing about the trades that are open. */
const BRINGS = /^(?:use|copy|import|bring)\b.*\b(?:trades?|positions?|account|0x[0-9a-f]*)\b/i;
export function asked(plug: Plug, typed: string, known_: boolean, row?: Row): Asked | null {
  const text = inEnglish(typed);
  // "Did you mean" asks, and no half of an answer stands over its choices.
  if (row?.thing.is === 'more' && row.thing.ask) return null;
  // The security page by its own title: its row opens it, also while the account is still being read.
  if (row?.acts?.[0]?.id === 'closed' || namesSecurity(text)) return null;
  // Home and the phone have room for the figures beside "nobody knows".
  const figures = row?.id === 'question' && asksAdvice(inOurWords(text)) ? toldOf(plug, inOurWords(text).trim()) : null;
  if (figures) return figures;
  if (row?.id === 'question')
    return {
      ...NOTHING,
      title: row.title,
      ...(row.exact && { exact: row.exact }),
      lines: row.note ? [{ words: row.note }] : [],
      go: null,
      foot: '',
      ...(row.picture && { picture: row.picture }),
    };
  const word = asksWord(text) ? wordIs(text.trim().toLowerCase()) : null;
  if (word) return word;
  // Those are read from an address, and none of them is a trade of this account.
  if (plug.real && asksRealTrades(text)) return null;
  // The rows say that it isn't here. An answer to half of the words would be one to another question.
  if (lacking({ plug }, text) || lostThing(text) || overTime(inOurWords(text)) || asksWatch(text) || trails(text)) return null;
  // An order that waits, a trade that shall grow, and a target for each part: the row does it, asks which one, or says what stands in the way.
  if (row && (changesOrder(text) || growsTrade(text) || severalTargets(text))) return null;
  // One line says what this money is, on every screen the same.
  if (row && (asksHow(text) || /^(?:close|exit) (?:my |the )?(?:trade|position)[.!]?$/i.test(text.trim()))) return null;
  if (row?.id === 'answer' && (asksRealMoney(text) || asksRealPrices(text))) return null;
  // "Can I afford another 1000 on btc" is a trade that isn't made yet: its line asks where it ends, and then says what it leaves.
  const shelf = marketsOf(plug);
  if (row?.thing.is === 'line' && ordinary(text, (w) => shelf.calls.has(w) || shelf.said.has(w))) return null;
  // "Long btc 1000 and sell half at 70000": the line says that it holds two sides. The price of Bitcoin would stand in place of that.
  if (row?.thing.is === 'line' && row.off?.startsWith('Two sides:')) return null;
  // "Long sol $1500 at 61", with the price at 60: the line asks whether to wait or go in now.
  if (row?.thing.is === 'line' && row.off && offersToWait(row.thing.said.next)) return null;
  // "Nvidia and gold" is the list of the two, and not which of them did better.
  if (row?.named) return null;
  const t = inOurWords(text).trim();
  // "Eth orders down" moves them, and the line asks what it still needs. Ethereum's price would stand in place of that question.
  if (row?.id === 'moves' && row.off && !ASKS.test(t)) return null;
  // While another account is on screen, a move is asked of that one: its picture and its line answer, never a sum of the person's own coins.
  if (WHAT_IF.test(t) && borrowedNow(plug)) return null;
  // With a trade open the big line and its card answer that one. Who only owns coins is answered here.
  if ((whatIf(t) !== null && known(plug.positions.read())?.length) || (plug.copy && BRINGS.test(t))) return null;
  const paid = known_ ? null : shortly(plug, t);
  if (paid) return paid;
  // "Why can’t I withdraw my money" is no question about what that money made.
  const leaves = !known_ && (asksWhatLeaves(t) || asksPastWithdrawal(t)) && !namedIn(plug, t).length ? plug.rest?.told(t) : null;
  if (leaves) return { ...leaves, foot: leaves.before ?? OWN };
  if (plug.reading && readsTrading(t))
    return { ...NOTHING, title: 'Your trading', lines: [], go: null, page: ['Open Activity', { k: 'activity' }], foot: '', reads: true };
  const does = DOES.test(t) || (known_ && !ASKS.test(t)) || (!ASKS.test(t) && formsOf(plug, t).length > 0);
  const is =
    whyMoved(plug, t) ??
    (known_ && !ASKS.test(t) && !/\b(price|fees?|funding|pnl|p&l|balance)\b/i.test(t) ? null : toldOf(plug, t)) ??
    (does ? null : (whichMoved(plug, t) ?? whatIs(plug, t))) ??
    (/^what(['’]?s| is)( the| an?)? \S+( \S+)?\s*\?*$/i.test(t) && namedIn(plug, t).length === 1
      ? toldOf(plug, `how is ${namedIn(plug, t)[0]!.symbol} doing`)
      : null);
  if (is) return is;
  if (!known_ && questionsOn(plug) && soundsLikeQuestion(t) && !ASKS.test(t) && !manualSays(t) && !formsOf(plug, t).length)
    return comes(plug);
  if (does || known_ || t.length < 6 || !ASKS.test(t) || formsOf(plug, t).length) return null;
  // The engine answers from this person's account. Asked about everybody, or about one coin its answer doesn't name, it would answer another question.
  const own = /\b(i|my|me|mine|we|our)\b/i.test(t) || /\b(stops?|liquidat\w*|deposits?|withdraw\w*|transfer\w*|orders?|keys?)\b/i.test(t),
    x = own ? (plug.rest?.told(t) ?? null) : null,
    about = namedIn(plug, t)[0],
    says =
      x &&
      (x.lines.length || x.days?.length || x.title.startsWith('No ')) &&
      x.title !== 'I can’t answer that yet' &&
      (!about || JSON.stringify([x.title, x.lines]).includes(about.symbol));
  // one fee whose worth nobody knows: another sum would leave it out and not say so
  const missing = own && !x && !about && plug.rest?.uncounted?.(t) ? notPaid(plug, t) : null;
  if (missing) return unpaid(missing);
  const late = !says && /\s/.test(t) ? comes(plug) : null;
  if (late) return late;
  // The page that answers it for any address stands in the list. "I can’t answer that yet" would cover it.
  if (!says && (questionOf(text)?.intent === 'sleep' || manualSays(t))) return null;
  return says
    ? { ...x, foot: x.ended?.counts ?? x.before ?? OWN }
    : ((own ? paidFees(plug, t) : null) ?? (/\s/.test(t) ? notKnown(plug, t) : null));
}
/** A payment keeps its route even when blocked. A trade also keeps its row while the only missing figures are being read. */
export const understood = (rows: readonly Row[]): boolean =>
  rows.some((r) => {
    if (r.moneyRoute) return true;
    if (!r.off) return r.typed || r.thing.is === 'line';
    // A coin can't be bought with its stop. The line asks which of the two it should be, and no form stands in its place that leaves the stop out.
    if (r.thing.is === 'line' && r.off.startsWith('A coin gets its stop') && r.thing.said.next.length) return true;
    return (
      r.thing.is === 'line' &&
      r.thing.said.problems.some((p) => p.reading) &&
      !r.thing.said.problems.some((p) => p.weight === 'stops' && !p.reading)
    );
  });
/** A line of the finder that would ask one more thing in a window of its own. There is no such window here, so it isn't offered. */
export const endsHere = (r: Row): boolean => (r.do ?? r.acts?.[0]?.do)?.to === 'ask' || r.id === 'topic:person';
/** Where the answer leads: only to rooms that are here. */
export const leadsTo = (x: Asked): readonly [string, Page] | null =>
  x.page
    ? x.page
    : x.coin
      ? [`Open ${x.title}`, x.coin]
      : x.go?.to === 'money'
        ? ['Open Money', { k: 'money' }]
        : x.go?.to === 'journal'
          ? ['Open Activity', { k: 'activity' }]
          : null;
const easy = (w: string): string =>
  plain(w)
    .replace('Trading P&L before costs', 'Your trades, before that')
    .replace('Net P&L', 'It made')
    .replace('No declined orders found', 'No order of yours was refused')
    .replace(/ · Est\. at stop$/, ', at its stop loss')
    .replace(/withdrawable$/, 'can leave now')
    .replace(/, with its coins$/, ' and its coins')
    .replace(
      /^Check stops · (.+)$/,
      (_, w: string) => `${w.replace(/, ([^,]+)$/, ' and $1')} ${w.includes(',') ? 'have' : 'has'} no stop loss`,
    )
    .replace(/^(−?)(\$[\d.,]+) in 24 hours$/, (_, m: string, v: string) => `You are ${m ? 'down' : 'up'} ${v} in 24 hours`);

/** Red is for what was lost. What is only held back, or missing, is amber. */
const inkOf = (l: Told['lines'][number] & { good?: boolean }): string =>
  l.good !== undefined
    ? l.good
      ? 'up'
      : 'down'
    : l.amount && l.amount.startsWith('-')
      ? 'down'
      : l.bad
        ? 'warn'
        : l.amount
          ? tone(l.amount)
          : '';
/** How much of it they own, wherever it lies. */
function Yours({ of }: { of: string }): JSX.Element | null {
  const plug = usePlug(),
    { all, amount, worth } = ownedOf(useSomeRead(plug.holdings), of);
  const there = useCoinThere(of);
  useLive<unknown>(missingOf(plug) ?? NEVER);
  return (
    <>
      {all.length ? (
        <p>
          <span>
            {unreadHere(plug, of, missingOf(plug)).length ? `${SOME}:` : 'You own'} {many(amount, 5)}
          </span>
          <i />
          <strong>{cash(worth)}</strong>
        </p>
      ) : null}
      {there.map((x) => (
        <p key={x.id}>
          <span>
            {x.name}: {many(x.amount, 5)}
          </span>
          <i />
          <strong>{cash(x.cents)}</strong>
        </p>
      ))}
    </>
  );
}
export function ToldSum({ x }: { x: Asked }): JSX.Element {
  const { manual: page } = x;
  return (
    <>
      {x.reads ? <ReadSum /> : x.picture ? null : <Lines x={x} />}
      {/* What is said beside a picture stands right under the answer, as on the desk. */}
      {x.picture && !x.reads
        ? x.lines.map(({ words }) => (
            <p key={words} className="a-words">
              {words}
            </p>
          ))
        : null}
      {x.picture && !x.reads ? <Drawn of={x.picture} /> : null}
      {page ? (
        <button type="button" className="manual-more" onPointerDown={(e) => e.preventDefault()} onClick={() => manual.open(page)}>
          Read more
        </button>
      ) : null}
    </>
  );
}
/** The account of an answer, in the writing of Home and the phone. */
export function Drawn({ of }: { of: AccountPicture }): JSX.Element {
  const plug = usePlug();
  useLive(plug.markets);
  const by = marketsBy(plug);
  return (
    <Picture
      of={of}
      ink={{
        cash,
        price: (id, v) => priced(by.get(id) ?? null, v),
        far: (v) => pct(v, 1, false),
        face: (r) => <Face of={baseOf(plug, r.market)} share={by.get(r.market)?.group === 'stock'} />,
      }}
    />
  );
}
function Lines({ x }: { x: Asked }): JSX.Element {
  const days = x.days?.filter((d, i, all) => d.amount !== null || all.some((y, j) => j > i && y.amount !== null)) ?? [],
    far = Math.max(...days.map((d) => Math.abs(toPixel(d.amount ?? '0'))), 1e-9);
  if (!x.lines.length && x.topic)
    return (
      <div className="a-told read">
        {x.market ? (
          <p>
            <span>
              <Dated id={x.market}>Price now</Dated>
            </span>
            <i />
            <strong>
              <Price id={x.market} live />
              <Moved id={x.market} live />
            </strong>
          </p>
        ) : null}
        {x.symbol ? <Yours of={x.symbol} /> : null}
        {x.topic.text.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
    );
  return (
    <div className="a-told">
      {days.length > 1 ? (
        <div className="a-days">
          {days.map((d, i) => {
            const v = toPixel(d.amount ?? '0'),
              h = (Math.abs(v) / far) * 50;
            return (
              <span key={i} title={d.amount === null ? d.words : `${d.words} ${cash(d.amount, true)}`}>
                {v ? (
                  <i
                    className={v > 0 ? 'up' : 'down'}
                    style={v > 0 ? { bottom: '50%', height: `max(2px,${h}%)` } : { top: '50%', height: `max(2px,${h}%)` }}
                  />
                ) : null}
                {days.length <= 12 || i % Math.ceil(days.length / 8) === 0 ? <small>{d.words}</small> : null}
              </span>
            );
          })}
        </div>
      ) : null}
      {x.lines.slice(0, 6).map((l, i) => (
        <p key={i}>
          <span>{easy(l.words)}</span>
          {l.part ? (
            <i className="a-part">
              <b
                className={inkOf(l)}
                style={{ left: `${Math.min(...l.part) * 100}%`, width: `max(2px,${Math.abs(l.part[1] - l.part[0]) * 100}%)` }}
              />
            </i>
          ) : (
            <i />
          )}
          <strong className={inkOf(l)}>{l.amount ? gets(l.amount) : (l.text ?? '')}</strong>
        </p>
      ))}
    </div>
  );
}
export const titleOf = (x: Asked): string => (x.exact ? x.title : easy(x.title));
/** An empty list is theirs too. What is the same for everybody says so itself. */
export const footOf = (x: Asked): string => x.foot ?? (x.common ? 'Of everything that trades enough here.' : x.coin ? '' : OWN);
