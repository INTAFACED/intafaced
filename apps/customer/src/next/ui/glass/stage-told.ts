/**
 * What people ask about their own money and about one coin, each answered with the figure that stands on its own page. A question that nobody can answer
 * ("will it rise?") gets told so, with what is known beside it. Null: it is none of these, and somebody else may answer.
 */
import { ownedOf } from '../../base/owned-of.ts';
import { scheduleWords } from '../../base/spread.ts';
import { scheduledOrders } from '../../base/spread-orders.ts';
import { someRead } from '../../base/known.ts';
import { centsOf, centsTo, drawn, nearest, noBetter } from '../../base/cents.ts';
import { farTold } from '../../base/distance.ts';
import { alertStateLabel, goesSays, isOpen } from '../../base/alerts.ts';
import { rateOf, wholeOf } from '../../base/aside.ts';
import { coinsWithStops, positionsWithExits } from '../../base/held.ts';
import { currentStop, stopRisk } from '../../base/held-now.ts';
import { coverAll, forAll, openPart } from '../../base/cover.ts';
import { safeAgainst } from '../../base/safe-short.ts';
import { stillGoes } from '../../base/fired.ts';
import { metNoun, stopNoun } from '../../base/stop-words.ts';
import { dayIn, dayOf, spanWords, type DayMove } from '../../base/day.ts';
import { dateWords } from '../columns/locale.ts';
import { alsoNow, alsoWords, sortsOf, tradesItself, walkBeside } from '../../base/also.ts';
import { coinAt, doubtsOf, endedNow, holdersOf, holdsNone, ideasMost, liesIn } from '../../base/also-said.ts';
import { countOf, yoursOf } from '../../base/also-count.ts';
import { ideasMoved } from '../../base/ideas-moved.ts';
import { abs, add, cmp, div, isDec, mul, neg, places, round, sign, sub } from '../../base/dec.ts';
import { money as grouped } from '../../base/format.ts';
import { accountAmount, countedIn, inCents, liesThere, madeInCents, mayHold, placeOf } from '../../base/total.ts';
import { allAtStops, atStops, type AtStops } from '../../base/at-stops.ts';
import { coinAtStops, forced, ifMoved } from '../../base/if-moved.ts';
import { boughtGain, madeBy, madeSince, sinceWords } from '../../base/made.ts';
import { asksSpend, canSpend } from '../../base/can-spend.ts';
import { asksToLeave, leaveTitle } from '../../base/leave-words.ts';
import { pageAsked, pageHow, questionAsked } from '../../base/manual.ts';
import { isOld, oldSince } from '../../base/old.ts';
import { ageNow } from '../../base/prices.ts';
import { whoIn } from '../../base/command/match.ts';
import { numbersIn } from '../../base/command/numbers.ts';
import { spanOf, type Span } from '../../base/when.ts';
import { asksTaxes } from '../../base/command/question-words.ts';
import type { Dec, Holding, Live, Plug, Position, Time, Trade } from '../../plug.ts';
import type { Also } from '../../plug/also.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Line as ActivityLine } from '../../plug/money.ts';
import type { Asked } from './asked.tsx';
import { term, wordIn } from '../../base/command/terms.ts';
import { asksTradeCost, tradeCostSize } from '../../base/command/our-words.ts';
import { gets } from '../columns/cents.ts';
import { booked, costs as estimatedCost, knownSubtotal, madeIn, missingFees, rowsIn } from '../columns/cents-of.ts';
import { feeAhead } from '../columns/outcome.ts';
import { costOf, day, everyTrade, hour, leftWords, long, marketsBy, plain, seenOf, waitingOrder, waitsAt, when } from '../columns/kit.tsx';
import { cash, many, pct, priced, whole } from '../columns/figure.ts';
import { walletHas } from '../columns/can.ts';
import { unreadHere } from '../columns/can-pay.ts';
import { nameOf as walletOrder, underOf, walletSays } from '../from-wallet/words.ts';
import { EVERY, fullDay, withOf } from '../pay/words.ts';
import { linesElsewhere } from '../columns/beside.tsx';
import { coinThere, elsewhereNow, missingOf } from '../../base/elsewhere.ts';
import { SOME, hadTotal, hadWords, leftOut } from '../columns/state.tsx';
import { whyNow } from '../columns/state-move.tsx';
import { NO_TAX_SUM } from '../../base/tax-words.ts';
import { NO_YEAR, yearLacks, yearLines } from '../columns/taxes.tsx';
import { broughtWords, guardsUnread, sharesOf, shareText, soon, waitingFor, type Soon } from '../columns/home.tsx';
import { keptFrom, leavesOf, LIMIT } from '../columns/leaves.ts';
import { outcomeOf } from '../columns/outcome.ts';
import { leftFor } from '../columns/left.ts';
import { baseOf, isStanding, known, leadsTo, needs, placePage, type Need, type Page } from '../columns/trail.ts';
import { became, changeOver, countedSince, isChecked, spanFrom, told as partsOf } from './since.ts';
import { splitCents } from '../first/parts.ts';
import { countedOf, projectAll, readNow } from '../sheet/rows.ts';
import { ideasAtStop, notCounted, onTheWay, ownAt } from './sums.tsx';
import { asksAhead } from '../../base/command/question-words.ts';
import { LAST_TRADE, asksMissed, asksNext, asksSafe, dealNamed, formsOf, lastNamed, namedIn, type Deed } from './stage-ask.ts';

const DAY = 86_400_000,
  NOTHING = { go: null, topic: null, about: { kind: 'something else', id: null } } as const;
type Line = Asked['lines'][number] & { good?: boolean };
const MINE = 'From your own account, as it is now.';
const usd = (v: number | Dec, plus = true): string => cash(typeof v === 'string' ? v : drawn(v), plus);
/** Gain or loss as it is written. Nothing gained and nothing lost has no colour. */
const toned = (words: string, text: string): Line => ({ words, text, ...(/[1-9]/.test(text) ? { good: !text.startsWith('−') } : {}) });
const gain = (words: string, v: number | Dec): Line => toned(words, usd(v));
/** The same of what was booked: under a dime it keeps its digits. */
const made = (words: string, v: Dec): Line => toned(words, booked(v, true));
const says = (words: string, text: string): Line => ({ words, text }),
  share = (words: string, v: Dec | null | undefined): Line => (v === null || v === undefined ? says(words, '–') : toned(words, pct(v)));
const say = (title: string, lines: readonly Line[], page: readonly [string, Page] | null, foot?: string): Asked => ({
  ...NOTHING,
  title,
  lines,
  ...(page ? { page } : {}),
  ...(foot === undefined ? {} : { foot }),
});
const read = (title: string, words: readonly string[], page: readonly [string, Page] | null, foot = ''): Asked => ({
  ...NOTHING,
  title,
  lines: [],
  topic: { id: 'said', title, text: words, go: null },
  ...(page ? { page } : {}),
  foot,
});
const nameOf = (a: Asset): string => a.name ?? a.symbol,
  coin = (a: Asset): readonly [string, Page] => [`Open ${nameOf(a)}`, { k: 'coin', id: a.id }],
  ACTIVITY = ['Open Activity', { k: 'activity' }] as const satisfies readonly [string, Page];
const sum = (all: readonly (number | Dec | null | undefined)[]): number => all.reduce<number>((n, x) => n + Number(x ?? 0), 0),
  some = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
/** How many lines an answer has room for. */
const MOST = 6;
/** The first of a sum in at most `most` lines, the last of them what the others come to, so that the lines are all that the title counts. */
function upTo<T>(most: number, all: readonly T[], line: (x: T) => Line, others: (more: string, rest: readonly T[]) => Line): Line[] {
  const cut = all.length > most ? most - 1 : all.length;
  return [
    ...all.slice(0, cut).map(line),
    ...(cut < all.length ? [others(`${all.length - cut}${cut ? ' more' : ''}`, all.slice(cut))] : []),
  ];
}
/** Lines for several lists in one answer: one for each that holds anything, and the others for whichever still has the fewest. */
function roomFor(most: number, long: readonly number[]): readonly number[] {
  const has = long.map((n) => Math.min(n, 1));
  for (let left = most - sum(has); left > 0; left--) {
    const next = has.reduce((best, n, i) => (n < long[i]! && (best < 0 || n < has[best]!) ? i : best), -1);
    if (next < 0) break;
    has[next]! += 1;
  }
  return has;
}

// ---------------------------------------------------------------- how something is done
const HOW: Readonly<Record<Deed, readonly [string, string]>> = {
  buy: ['How you buy', 'Say how much, read the review, then hold the button. The coin is yours and stays in trading until you sell it.'],
  sell: ['How you sell', 'Say how much of it, read the review, then hold the button. The dollars land where the coin was.'],
  long: [
    'How you go long',
    'You earn when the price rises and lose when it falls. Say how much and where it stops, read the review, then hold the button.',
  ],
  short: [
    'How you go short',
    'You earn when the price falls and lose when it rises. Say how much and where it stops, read the review, then hold the button.',
  ],
  close: ['How you close a trade', 'Open it, press Close or Close half, read the review, then hold the button.'],
  stop: [
    'How you set a stop loss',
    'Set the trigger price. The exchange keeps the stop loss active when you close the app. The fill price can differ.',
  ],
  margin: ['How a trade gets more margin', 'Open the margin of the trade and say how much goes in, read the review, then hold the button.'],
  target: [
    'How you set take profit',
    'Set the trigger price. The exchange keeps the take profit active when you close the app. The fill price can differ.',
  ],
  withdraw: [
    'How you withdraw',
    'Say how much, read the review, then hold the button. If a code is asked for, type it. It goes from trading to your own wallet.',
  ],
  send: [
    'How you send money',
    'Choose who, say how much, then hold the button. For a new address you type its last four signs. What is sent can’t be taken back.',
  ],
  add: [
    'How you add money',
    'Open Add money and copy your address. It says there what may be sent to it and on which network: anything else may be lost.',
  ],
  alert: ['How you set an alert', 'Say at which price. We watch it also with the app closed, and it trades nothing.'],
};
function howTo(plug: Plug, t: string): Asked | null {
  const rest = /^(?:how|where) (?:do|can|could|should|to|would)(?: i| you| we)?\b\s*(.+)$/.exec(t)?.[1];
  if (!rest) return null;
  if (/^(undo|take back|go back|reverse)\b/.test(rest))
    return read(
      'How you undo',
      [
        'Type “undo” here. It reverses a stop loss, a take profit, an open order, an alert or a withdrawal that hasn’t left. Fills and sent money can’t be undone.',
      ],
      null,
    );
  const f = formsOf(plug, rest)[0];
  const page = f && pageHow(t);
  return f ? { ...read(HOW[f.deed][0], [HOW[f.deed][1]], [f.verb, f.page]), ...(page ? { manual: page.id } : {}) } : null;
}

// ---------------------------------------------------------------- words of the trade
export const wordIs = (t: string): Asked | null => {
  const own = questionAsked(t);
  if (own) return { ...read(own.title, [own.opens], null), manual: own.id };
  if (!/^(what('?s| is| are| does)|whats|explain|define|meaning of|how (do|does|is))\b/.test(t) || /\b(i|my|me)\b/.test(t)) return null;
  const w = wordIn(t),
    asked = pageAsked(t),
    page = asked ?? (w && pageAsked(`what is ${w.title}`)),
    // "Trailing stop" holds the word "stop", and its page says what trails.
    said = term(t) ?? (asked ? { title: asked.title, note: asked.opens } : w);
  return said && { ...read(said.title, [said.note], null, 'The same for everybody.'), ...(page ? { manual: page.id } : {}) };
};
/** "What can I spend": the sum of Money, where there is one of theirs. */
function spending(plug: Plug, t: string): Asked | null {
  const x = asksSpend(t) ? canSpend(plug, (v) => usd(v, false)) : null;
  return x && { ...read(x.title, x.words ? [x.words] : [], ['Open Money', { k: 'money' }]), manual: 'money', exact: true };
}

// ---------------------------------------------------------------- his own figures
/** While something of his isn't read, nobody says that he has none of it. Null: it was read. */
const notRead = (what: string, of: Live<unknown> | undefined): Asked | null => {
  const k = of?.read();
  return k && 'value' in k
    ? null
    : say(
        `Your ${what} ${k?.is === 'loading' ? 'are still being read' : 'can’t be read right now'}`,
        [],
        ['Upcoming', { k: 'next' }],
        'So nothing is said about them. Try again in a moment.',
      );
};
/** By what was read last nothing of it is there, and that may have changed since. So nobody says "none" yet. Null: it was read just now. */
const notSure = (what: string, of: Live<unknown> | undefined): Asked | null =>
  isOld(of) ? say(`Your ${what} are being checked`, [], ['Upcoming', { k: 'next' }], 'It takes a moment.') : null;
/** What is at risk now can't be told from a reading of before: neither a loss of then nor "nothing". It says when that was, and no figure of it. */
const notNow = (plug: Plug, ...of: readonly (Live<unknown> | undefined)[]): Asked | null => {
  const at = oldSince(...of);
  if (at === null) return null;
  // An order without an answer and a transfer that waits for their code stay true, and nobody may send either again.
  const waits = needs(plug).filter(isStanding),
    [first] = waits;
  return say(
    'Your current risk can’t be confirmed',
    waits.slice(0, 5).map((n) => says(n.words, n.says ?? 'waits')),
    first ? [first.act, first.page] : ['Upcoming', { k: 'next' }],
    `${hadWords(at, 'Your account was last read')}. We keep checking.`,
  );
};
/**
 * What a list of theirs has of this, or what is said in its place: while it isn't read, and where a reading of before has none of it, which may have
 * changed since. So "none" can only be said of what was read just now.
 */
function listed<T>(
  what: string,
  of: Live<readonly T[]> | undefined,
  is?: (one: T) => unknown,
): { no: Asked } | { no: null; all: readonly T[] } {
  const k = of?.read();
  if (!of || !k || !('value' in k)) return { no: notRead(what, of)! };
  const all = is ? k.value.filter(is) : k.value,
    no = all.length ? null : notSure(what, of);
  return no ? { no } : { no, all };
}
const noTrades = (plug: Plug): Asked | null => notRead('trades', plug.positions),
  noCoins = (plug: Plug): Asked | null => notRead('coins and dollars', plug.holdings) ?? notSure('coins and dollars', plug.holdings);
type Unread = ReturnType<typeof unreadHere>;
/** Under a sum that a place could be missing from. Undefined: all of it was read, and the usual words stand there. */
const notAll = (unread: Unread): string | undefined => (unread.length ? `${leftOut(unread)} This may not be all of it.` : undefined);
const low = (words: string): string => words[0]!.toLowerCase() + words.slice(1);
/** Nothing of it was found, and a place where it could lie wasn't read: that is no "none". */
const unsureOf = (a: Asset): string => `Your ${nameOf(a)} balance is unknown right now`;
const mineOf = (plug: Plug, a: Asset) => {
  const { all, amount, worth } = ownedOf(someRead(plug.holdings.read()), a.symbol),
    /** One coin can be traded in several markets at once. */ ps = (known(plug.positions.read()) ?? []).filter((x) =>
      a.markets.includes(x.market),
    );
  const inOwn = walletHas(plug, a.symbol);
  return {
    all,
    own: all.length > 0,
    amount,
    /** Null: he has it, and what it is worth isn't known now. */ value: worth,
    day: all.length && all.every((h) => h.day) ? tot(all.map((h) => h.day!)) : null,
    ps,
    /** Where more of it could lie and nobody could look: with any of these, `all` is a part and an empty one says nothing. */ unread:
      unreadHere(plug, a.symbol),
    /** What of it lies in their wallets that aren't open. */ there: coinThere(elsewhereNow(plug), a.symbol),
    /** Where more of it could lie, over all their wallets. */ unreadAnywhere: unreadHere(plug, a.symbol, missingOf(plug)),
    /** What their own wallet says of it, where nothing is listed. With this nobody says "none" either. */ inOwn: all.length
      ? null
      : walletSays(inOwn, a.symbol, !!a.own),
    /** Some of it lies there. */ lies: inOwn.is === 'has',
  };
};
/** What stands where nothing of it is listed. "None" only once every place was read. */
const noneOf = (x: ReturnType<typeof mineOf>, a: Asset): string =>
  x.there[0]
    ? `Your ${nameOf(a)} lies ${low(x.there[0].name)}`
    : x.unreadAnywhere.length || (x.inOwn && !x.lies)
      ? unsureOf(a)
      : x.lies
        ? `Your ${nameOf(a)} lies in your own wallet`
        : `You own no ${nameOf(a)}`;
/** "Your 0.5 BTC", or that this is only what could be read of it. */
const yours = (x: ReturnType<typeof mineOf>, a: Asset, amount: Dec = x.amount): string =>
  x.unread.length ? `${many(amount, 5)} ${a.symbol} that could be read` : `Your ${many(amount, 5)} ${a.symbol}`;
/** What was booked, day by day from the first. This is read whole. `plug.trades` isn't: it holds only what began in the last seven days, so no sum of a
 * longer time comes from it, and nobody is told from it that he never traded. One by one, `everyTrade` has them all. */
const pastOf = (plug: Plug) => plug.money?.days?.('ALL');
type Booked = Extract<ReturnType<NonNullable<ReturnType<typeof pastOf>>['read']>, { value: unknown }>['value'];
/** In place of a "none" that is said of some of them. Null: they were read just now. */
const notPast = (plug: Plug): Asked | null => notSure('past trades', pastOf(plug));
/** The same as `listed`. Where nothing can be added up, it names what is missing: the engine says it in a sentence. */
function pastIn(of: ReturnType<typeof pastOf>, is?: (d: Booked[number]) => unknown): { no: Asked } | { no: null; all: Booked } {
  const got = listed('past trades', of, is),
    k = of?.read();
  return got.no && k?.is === 'unknown' ? { no: { ...got.no, foot: `${k.why} No result is shown without it.` } } : got;
}
const past = (plug: Plug, s: Span | null): { no: Asked } | { no: null; all: Booked } =>
  pastIn(pastOf(plug), (d) => !s || (d.at >= s.from && d.at < s.to));
const tot = (all: readonly Dec[]): Dec => all.reduce<Dec>((n, v) => add(n, v), '0');
const leverageTitle = (v: Dec, held: Dec): string => {
  // Compare before dividing. For small trades only the final two-place display rounds up.
  return `Your trades are worth ${
    cmp(mul(v, '10', 'half-up'), held) < 0
      ? grouped(div(v, held, 'floor')).replace(/^0\.00$/, 'less than 0.01')
      : round(div(v, held, 'half-up'), 1, 'half-up').replace(/^(-?\d+)$/, '$1.0')
  } times what lies in trading`;
};
const LISTED = 7 * DAY;
/** Under every answer that adds up what was booked. */
export const BOOKED = 'What you closed and sold, with funding and fees. What you still hold isn’t in it.';
/** Coins sold in that time of which some weren't bought here: nobody knows what they cost, so what they made is in no sum. */
const blindIn = (of: Booked): string[] => [...new Set(of.flatMap((d) => d.blind ?? []))];
/** How many trades ended, and apart from that what closing brought: a part that was closed brings something while its trade goes on. */
const endedOf = (n: number, won: number, closed: string): Line[] => [
  says('Trades that ended', n ? `${n}, ${won} won` : 'none'),
  ...(n || /[1-9]/.test(closed) ? [toned('Closed, whole or in part', closed)] : []),
];
/** What some days made, in rows that come to the figure above them: what Activity says of the same days. */
const linesOf = (of: Booked): Line[] => {
  const won = sum(of.map((d) => d.won)),
    n = won + sum(of.map((d) => d.lost)),
    blind = blindIn(of),
    missing = missingFees(of),
    sums = madeIn(of),
    [closed, sold, funding, fees] = rowsIn(sums, missing) as [string, string, string, string];
  return [
    ...endedOf(n, won, closed),
    ...(Number(sums.sold) ? [toned('Coins you sold', sold)] : []),
    ...(blind.length ? [says(`What you made on the ${blind.join(', ')} you sold`, 'not known')] : []),
    toned('Funding', funding),
    toned('Fees', fees),
    ...(missing ? [says('Network fees not known', String(missing))] : []),
  ];
};
/** A sum that a fee is missing from, in the digits of Activity. */
const subtotal = (v: Dec): string => booked(v, true);
/** What has no price now is in no sum, so it is named beside it. */
const unpriced = (of: readonly string[]): Line[] => (of.length ? [says('Not counted, no price now', [...new Set(of)].join(', '))] : []);
/** Their own money beside a copied account. */
const NOT_COUNTED = ', not counted';
const NOT_READ = 'not read';
const WHERE = {
  wallet: 'In your wallet',
  trading: 'In trading',
  spending: 'To spend',
  protected: 'In protected money',
  ideas: 'With your ideas and copies',
  orders: 'In your wallet for orders',
  savings: 'In your savings',
} as const;
/** "How much btc do I have", "my sol", "how much money do I have". */
function iHave(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  const asks =
    /\b(have|own|hold|holding|got|left|worth|value)\b/.test(t) &&
    /\b(i|my|mine)\b/.test(t) &&
    !/\b(lost|made|make|lose|earned|trades?|positions?|stops?|orders?|alerts?|paid|pay|fees?|funding|sent|send|leverage)\b/.test(t);
  if (a) {
    if (!asks && !/^(show )?(me )?my (\S+|\S+ \S+)$/.test(t)) return null;
    const no = noCoins(plug) ?? noTrades(plug) ?? notSure('trades', plug.positions);
    if (no) return no;
    const open = mineOf(plug, a),
      { there } = open,
      // theirs wherever it lies: what may be sold of it is asked of the open wallet elsewhere
      x = {
        ...open,
        unread: open.unreadAnywhere,
        own: open.own || there.length > 0,
        amount: add(open.amount, ...there.map((one) => one.amount)),
        value: open.value === null ? null : add(open.value, ...there.map((one) => one.cents)),
        day: there.length ? null : open.day,
      },
      account = plug.account.read(),
      share =
        account.is === 'known' && account.value.everything && !x.all.some((h) => h.aside) && seenOf(plug).holdings.read().is === 'known'
          ? sharesOf(plug).find((part) => part.id === a.symbol)
          : undefined;
    const trade = x.ps.map((p) => gain(`Your ${p.side} ${p.leverage}×, worth ${whole(p.value)}`, madeInCents(p)));
    return x.own
      ? say(
          `${x.unread.length ? `${SOME}:` : 'You own'} ${many(x.amount, 5)} ${a.symbol}${x.value === null ? '. What it is worth isn’t known now' : `, worth ${usd(x.value, false)}`}`,
          [
            ...x.all.map((h) => says(h.onItsWay ? 'On its way' : WHERE[h.where], `${many(h.amount, 5)} ${a.symbol}`)),
            ...there.map((one) => says(one.name, `${many(one.amount, 5)} ${a.symbol}`)),
            ...(share?.tenths != null && x.value !== null && share.value !== null && cmp(share.value, x.value) === 0
              ? [says('Of everything you have', shareText(share))]
              : []),
            ...(x.day === null || x.unread.length ? [] : [gain('In 24 hours', x.day)]),
            ...trade,
          ],
          coin(a),
          notAll(x.unread),
        )
      : say(
          noneOf(x, a),
          trade.length ? trade : [says(oldPrice(plug, a) ?? 'Price now', price(plug, a))],
          coin(a),
          x.unread.length ? `${leftOut(x.unread)} Try again in a moment.` : (x.inOwn ?? undefined),
        );
  }
  const read = plug.money?.places?.read(),
    places = known(read) ?? [],
    account = known(plug.account.read());
  if (!account) return null;
  const where = /\b(?:in|on|inside) (?:my |the )?(wallet|trading|spending|protected)\b/.exec(t)?.[1] as keyof typeof WHERE | undefined,
    place = places.find((p) => p.where === where);
  if (where && /\b(how much|what|money|cash)\b/.test(t) && !/\b(send|move|put|did|get)\b/.test(t)) {
    const no = noCoins(plug) ?? notRead('balances', plug.money?.places);
    if (no) return no;
    if (!place || place.read === 'unknown') return say(`${place?.name ?? WHERE[where]}: ${NOT_READ}`, [], ['Open Money', { k: 'money' }]);
    if (place.read === 'old' || read?.is === 'old')
      return say(
        `${hadWords(place.at, place.name)}: ${usd(place.value, false)}`,
        [],
        ['Open it', placePage(place.where)],
        'This is the last balance we read.',
      );
    const here = (known(plug.holdings.read()) ?? []).filter((h) => h.where === where && !h.onItsWay),
      all = here.filter((h) => Number(h.value)).sort((x, y) => Number(y.value) - Number(x.value)),
      dark = here.filter((h) => h.value === null).map((h) => h.asset),
      unread = unreadHere(plug).filter((g) => g.where === where);
    return say(
      `${place.name}${unread.length ? ', what could be read' : ''}: ${usd(place.value, false)}`,
      [
        ...all.slice(0, 5).map((h) => says(h.asset === 'USDC' ? 'Dollars' : (h.name ?? h.asset), usd(inCents(h)!, false))),
        ...(all.length > 5 ? [says(`${all.length - 5} more`, usd(tot(all.slice(5).map((h) => inCents(h)!)), false))] : []),
        ...unpriced(dark),
      ],
      ['Open it', placePage(place.where)],
      notAll(unread),
    );
  }
  if (/\bhow much\b.*\b(spend|use|trade with|buy with|invest)\b/.test(t) && !/\b(did|leverage)\b/.test(t)) {
    const no = notSure('balances', plug.account) ?? (plug.money?.places && notSure('balances', plug.money.places));
    if (no) return no;
    const { free } = wholeOf(account);
    return say(
      free === null ? 'What you can use in trading isn’t known right now' : `You can use ${gets(free)} in trading`,
      places.map((p) => {
        const may = leavesOf(p, known(plug.money?.gaps.read()) ?? []);
        if (may.now && may.label !== LIMIT && !p.aside && keptFrom(plug.pay?.now.read(), may.amount)) may.label = 'Can move now';
        return says(
          `${p.name}, ${may.label[0]!.toLowerCase()}${may.label.slice(1)}`,
          may.amount === null ? NOT_READ : usd(may.amount, false),
        );
      }),
      ['Buy a coin', { k: 'markets', buy: true }],
    );
  }
  const cashOnly = /\b(cash|dollars?|usdc?)\b/.test(t);
  if (
    !/\b(money|cash|dollars?|usdc?|balance|worth|total|everything|account|portfolio|coins?|assets?|own|have)\b/.test(t) ||
    !(
      asks ||
      /^(what('?s| is) )?(whats )?(my|the|account) (\w+ )?(balance|total|money|cash|portfolio|net worth|worth)$|^(my )?(balance|portfolio|net worth|total|money)$/.test(
        t,
      )
    ) ||
    /\b(which|what) coins?\b|\b(rose|fell|up|down|most|best|worst|mov\w+|when)\b/.test(t)
  )
    return null;
  if (cashOnly) {
    const no = noCoins(plug);
    if (no) return no;
    const usdc = (known(plug.holdings.read()) ?? []).filter((h) => h.asset === 'USDC'),
      cents = countedIn(usdc),
      there = coinThere(elsewhereNow(plug), 'USDC'),
      unread = unreadHere(plug, 'USDC', missingOf(plug)).filter((g) => !g.aside),
      sum = usd(tot([...cents, ...there].map((h) => h.amount)), false);
    return say(
      !unread.length
        ? `You have ${sum} in dollars`
        : cents.length || there.length
          ? `${SOME}: ${sum} in dollars`
          : 'How much you have in dollars isn’t known now',
      [
        ...usdc.flatMap((h) => [
          says(
            `${h.onItsWay ? 'On its way' : WHERE[h.where]}${h.aside ? NOT_COUNTED : ''}`,
            usd((h.borrowed && liesThere(h)) || h.amount, false),
          ),
          ...(h.borrowed ? [says('Borrowed', usd(neg(h.borrowed.cents), false))] : []),
        ]),
        ...there.map((one) => says(one.name, usd(one.amount, false))),
      ],
      ['Open Money', { k: 'money' }],
      notAll(unread),
    );
  }
  const drawn = seenOf(plug).account.read(),
    day = plug.change('1D', 'place').read(),
    did = madeSince(day, placeOf(account)),
    last = drawn.is === 'old' ? drawn.value.everything : undefined,
    equity = accountAmount(account, 'equity'),
    total = account.everything && !isOld(plug.account) ? account.everything : null,
    unread = total ? unreadHere(plug, undefined, missingOf(plug)).filter((g) => !g.aside) : [],
    others = total ? elsewhereNow(plug).flatMap(linesElsewhere) : [],
    // the last total stands with its time, and never as what there is now
    no = last ? null : notSure('balances', plug.account);
  if (no) return no;
  return say(
    total
      ? `${unread.length ? `${SOME}:` : 'You have'} ${usd(total, false)}`
      : drawn.is === 'old' && last
        ? `${hadTotal(drawn.at, drawn.value.part)}: ${usd(last, false)}`
        : equity === null
          ? 'What lies in trading isn’t known now'
          : `You have ${usd(equity, false)} in trading. The rest isn’t known now`,
    [
      ...places.map((p) =>
        says(`${p.name}${p.aside ? NOT_COUNTED : ''}`, p.read !== 'known' || read?.is === 'old' ? NOT_READ : usd(p.value, false)),
      ),
      ...others.map((one) => says(one.name, one.amount === null ? NOT_READ : usd(one.amount, false))),
      ...(did
        ? [gain(`Your trading account, ${sinceWords(did) ?? 'in 24 hours'}`, madeBy(did))]
        : day.is === 'old' || day.is === 'known'
          ? [says('Your trading account, in 24 hours', '–')]
          : []),
    ],
    ['Open everything', { k: 'worth' }],
    notAll(unread),
  );
}
const EARN =
  /\b(make|made|making|earn\w*|gain\w*|profits?|los[et]\w*|losing|pnl|p&l|up|down|doing|result|return|perform\w*|cost me|went|go|winn?\w*)\b/;
/** "How much did I make on btc", "what did I lose on eth last week". */
function onOne(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (
    !a ||
    !/\b(i|my|me)\b/.test(t) ||
    !EARN.test(t) ||
    (!/^(?:how|what|why|did|have|am|was|where|when)\b/.test(t) && /\b(?:buy|sell|close|long|short)\b/.test(t))
  )
    return null;
  const no = noCoins(plug) ?? noTrades(plug);
  if (no) return no;
  const x = mineOf(plug, a),
    s = spanOf(t, Date.now()),
    held = x.ps,
    own = x.day === null ? [] : [gain(`${yours(x, a)}, in 24 hours`, x.day)];
  if (s === 'unknown')
    return say(`I can’t tell you that time for ${nameOf(a)}`, own, coin(a), 'Ask for today, this week, last week, a month or all of it.');
  const inIts = (of: Booked) =>
      of.flatMap((d) => (d.markets ?? []).filter((m) => a.markets.includes(m.market)).map((m) => ({ at: d.at, ...m }))),
    /** What ended, in the cents of the lines, which come to the sum above them. The fee of buying what is still held is in that coin's own figure. */
    its = (of: Booked) => {
      const all = inIts(of).flatMap(({ at, made }) => (made === undefined ? [] : [{ at, made }])),
        cents = centsOf(all.map((m) => m.made));
      return all.map(({ at }, i) => ({ at, made: cents[i]! }));
    },
    dark = (of: Booked): Asked | null =>
      blindIn(of).includes(a.symbol)
        ? say(
            `What you made on the ${a.symbol} you sold isn’t known`,
            [
              says('Why', 'some of it wasn’t bought here'),
              gain('Fees and what else was booked', nearest(tot(inIts(of).map((y) => y.booked)))),
            ],
            coin(a),
          )
        : null,
    made = (v: Dec): string => `${cmp(v, '0') < 0 ? 'lost' : 'made'} ${usd(abs(v), false)}`;
  if (s) {
    const gone = past(plug, s);
    if (gone.no) return gone.no;
    const no = dark(gone.all);
    if (no) return no;
    const of = its(gone.all),
      unsure = of.length ? null : notPast(plug);
    if (unsure) return unsure;
    return say(
      of.length
        ? `Your ${a.symbol} trades ${made(tot(of.map((y) => y.made)))} ${s.words}, costs inside`
        : inIts(gone.all).length
          ? `You bought ${a.symbol} ${s.words} and sold none`
          : `Nothing was booked on ${a.symbol} ${s.words}`,
      [
        ...(of.length > 1 ? of.slice(-4).reverse() : []).map((y) => gain(dayName(y.at), y.made)),
        ...(of.length > 4 ? [gain('The days before', tot(of.slice(0, -4).map((y) => y.made)))] : []),
        ...(s.to > Date.now() ? held.map((p) => gain(`Your ${p.side}, still open`, madeInCents(p))) : []),
        ...(s.back === 'day' ? own : []),
      ],
      coin(a),
      BOOKED,
    );
  }
  if (/\bcosts?\b/.test(t) && held.length && held.every((p) => p.paid)) {
    const fees = tot(held.map((p) => p.paid!.fees)),
      funded = tot(held.map((p) => p.paid!.funding)),
      v = neg(add(fees, funded)),
      one = held.length === 1;
    return say(
      `Your ${a.symbol} ${one ? held[0]!.side : 'trades'} ${one ? 'has' : 'have'} ${cmp(v, '0') > 0 ? 'brought' : 'cost'} you ${usd(abs(v), false)} so far`,
      [
        gain('Fees', neg(fees)),
        gain('Funding', neg(funded)),
        ...(held.every((p) => p.carry) ? [gain('Funding in a day, at the rate of now', tot(held.map((p) => p.carry!.day)))] : []),
      ],
      coin(a),
    );
  }
  const gone = past(plug, null);
  if (gone.no) return gone.no;
  const unknown = dark(gone.all);
  if (unknown) return unknown;
  const of = its(gone.all),
    booked = tot(of.map((y) => y.made)),
    onlyBought = !of.length && inIts(gone.all).length > 0,
    bought = x.all.flatMap((h) => (h.bought ? [gain(`${yours(x, a, h.amount)}, since ${day(h.bought.at)}`, boughtGain(h)!)] : []));
  if (!of.length && !held.length)
    return (
      notPast(plug) ??
      say(
        onlyBought
          ? `You bought ${a.symbol} and have sold none`
          : x.unread.length
            ? `No ${a.symbol} trade of yours is booked. Your balance of it is unknown right now`
            : x.own || x.there.length
              ? `You own ${many(add(x.amount, ...x.there.map((one) => one.amount)), 5)} ${a.symbol}, and no trade of it is booked`
              : `No ${a.symbol} trade of yours is booked${x.inOwn || x.unreadAnywhere.length ? '' : ', and you own none'}`,
        bought.length ? bought : own,
        coin(a),
        notAll(x.unread) ?? x.inOwn ?? undefined,
      )
    );
  // what is booked is of all their wallets, and what is open only of the open one: no sum has both then
  const isApart = readNow(plug).apart === true,
    open = tot(held.map(madeInCents));
  return say(
    !isApart
      ? `Your ${a.symbol} trades ${made(add(booked, open))} in all`
      : of.length
        ? `The ${a.symbol} you closed ${made(booked)} in all`
        : `The ${a.symbol} trades of the open wallet ${made(open)} so far`,
    [
      ...(of.length ? [gain(`Booked since ${day(of[0]!.at)}`, booked)] : []),
      ...held.map((p) => gain(`Your ${p.side}, still open`, madeInCents(p))),
      ...(bought.length ? bought : own),
    ],
    coin(a),
    'Fees and funding inside. Coins you own are counted by themselves.',
  );
}
const sided = (x: { side: string }): string => (x.side === 'long' ? 'long' : 'short');
const newest = (of: readonly Trade[]): Trade | null => of.reduce<Trade | null>((x, y) => (x && x.closedAt >= y.closedAt ? x : y), null);
/** How the trade that ended last went. `open`: what stands beside it, where one coin was asked for. */
const endedAs = (plug: Plug, f: Trade, open: readonly Line[] = []): Asked =>
  say(
    `Your last trade: ${baseOf(plug, f.market)} ${sided(f)}, ${usd(f.result)}`,
    [says('Closed', when(f.closedAt)), says('Held', long(f.closedAt - f.openedAt)), gain('It made', f.result), ...open],
    ACTIVITY,
    'Fees and funding inside.',
  );
/** "My last SOL trade": the newest that is over in that coin. That there is none is only said from the whole list. */
function lastIn(plug: Plug, text: string): Asked | null {
  const a = lastNamed(plug, text);
  if (!a) return null;
  const no = notRead('ended trades', everyTrade(plug));
  if (no) return no;
  const its = (x: { market: string }): boolean => a.markets.includes(x.market),
    f = newest((known(everyTrade(plug)?.read()) ?? []).filter(its)),
    held = (known(plug.positions.read()) ?? []).filter(its),
    open = held.length
      ? held.map((p) => gain(`Your ${p.side}, still open`, madeInCents(p)))
      : plug.positions.read().is === 'known'
        ? []
        : [says('Whether one is open', 'not known now')],
    // One that the exchange doesn't list in full any more ended after it, so it isn't the last one.
    lost = someRead(plug.money?.untold?.read()).some((x) => its(x) && (!f || x.at >= f.closedAt));
  if (lost)
    return say(
      `How your last ${a.symbol} trade went isn’t known`,
      [...(f ? [gain(`The one before, closed ${when(f.closedAt)}`, f.result)] : []), ...open],
      ACTIVITY,
      'The exchange no longer lists every trade in full.',
    );
  if (f) return endedAs(plug, f, open);
  const whole = plug.money?.trades;
  if (!whole)
    return say(
      `No ${a.symbol} trade from the last 7 days is closed`,
      open,
      ACTIVITY,
      'Only trades that began in the last 7 days are known.',
    );
  const { untold, cut } = plug.money!;
  for (const list of [whole, untold, cut]) {
    const unsure = list && (notRead('ended trades', list) ?? notSure('ended trades', list));
    if (unsure) return unsure;
  }
  return known(cut?.read())
    ? say(`No closed ${a.symbol} trade of yours is listed now`, open, ACTIVITY, 'The exchange no longer lists your oldest trades.')
    : say(`You have no closed ${a.symbol} trade`, open, ACTIVITY, '');
}
/** "When did I buy SOL": the newest line of Activity that says so, in its words. That there is none is only said from the whole list. */
function dealIn(plug: Plug, text: string): Asked | null {
  const d = dealNamed(plug, text);
  if (!d?.lists.length) return null;
  for (const list of d.lists) {
    const no = notRead('trades', list);
    if (no) return no;
  }
  const all = d.lists.flatMap((list) => known(list.read()) ?? []),
    old = d.lists.some(isOld),
    part = all.some((x) => x.sums === null || x.coming?.length),
    last = all
      .flatMap((x) => x.lines.filter((l) => l.words.endsWith(` ${d.way}`)))
      .reduce<ActivityLine | null>((x, y) => (x && x.at >= y.at ? x : y), null);
  if (last) {
    const [, size, price] = /^([\d.]+) at ([\d.]+)$/.exec(last.more ?? '') ?? [],
      each = price && round(price, 6, 'half-up'),
      now = new Date(),
      at = new Date(last.at),
      date = dateWords(last.at, { day: 'numeric', month: 'short', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
    return say(
      [
        `${plain(last.words)}${size && each ? ` ${many(size)} at ${grouped(each, { places: places(each) })}` : ''}`,
        ...(at.toDateString() === now.toDateString() ? [] : [date]),
        hour(last.at),
      ].join(', '),
      [],
      ACTIVITY,
      old || part ? 'Not all of your trades could be read just now, so a newer one may be missing.' : '',
    );
  }
  const cut = plug.money?.cut;
  for (const list of [...d.lists, ...(cut ? [cut] : [])]) {
    const unsure = notRead('trades', list) ?? notSure('trades', list);
    if (unsure) return unsure;
  }
  if (part)
    return say(
      `Whether you ${d.way} ${d.asset.symbol} here isn’t known now`,
      [],
      ACTIVITY,
      'Not all of your trades could be read. Try again in a moment.',
    );
  return known(cut?.read())
    ? say(
        `No ${d.way === 'bought' ? 'purchase' : 'sale'} of ${d.asset.symbol} is listed now`,
        [],
        ACTIVITY,
        'The exchange no longer lists your oldest trades.',
      )
    : say(`You haven’t ${d.way} ${d.asset.symbol} here`, [], ACTIVITY, '');
}
/** His open trades, orders and alerts, and the trades that are over. */
function lists(plug: Plug, t: string): Asked | null {
  const own = /\b(i|my|mine|me)\b/.test(t),
    b = (m: string): string => baseOf(plug, m);
  if (
    !own &&
    !/^which (trades?|positions?|orders?)\b|^(open (trades|positions|orders|profit)|win ?rate(?: .+)?|pnl|p&l|leverage)$|^(best|worst|biggest|largest) (trade|win|loss)\b/.test(
      t,
    )
  )
    return null;
  const s = spanOf(t, Date.now()),
    time = s && s !== 'unknown' ? ` ${s.words}` : '';
  if (LAST_TRADE.test(t)) {
    const over = listed('ended trades', everyTrade(plug));
    if (over.no) return over.no;
    const f = newest(over.all);
    return f ? endedAs(plug, f) : say('No trade of yours ended yet', [], ACTIVITY, '');
  }
  const top =
    /\b(best|worst|biggest|largest|greatest|top)\b.*\b(trades?|win|wins|winner|loss|losses|loser|losers|winners|mistakes?)\b/.exec(t);
  if (top && s !== 'unknown') {
    /** Of an account that is only watched, seven days are known. A longer time that was named gets those, and is told so. */
    const whole = !!plug.money?.trades,
      from = whole ? 0 : Date.now() - LISTED,
      short = s && s.from < from,
      bad = top[1] === 'worst' || /^(loss|loser|mistake)/.test(top[2]!),
      over = listed(
        'ended trades',
        everyTrade(plug),
        (y) => y.closedAt >= Math.max(from, short || !s ? 0 : s.from) && (short || !s || y.closedAt < s.to),
      );
    if (over.no) return over.no;
    const all = [...over.all].sort((x, y) => cmp(x.result, y.result) * (bad ? 1 : -1)).slice(0, 5),
      f = all[0],
      named = whole || (s && !short) ? time : ' in 7 days';
    return say(
      short
        ? 'One by one, trades are known here for 7 days only'
        : f
          ? `Your ${bad ? 'worst' : 'best'} trade${named}: ${b(f.market)} ${sided(f)}, ${usd(f.result)}`
          : whole
            ? `No trade of yours ended${time}`
            : `No trade from the last 7 days ended${named === ' in 7 days' ? '' : named}`,
      all.map((y) => gain(`${b(y.market)} ${sided(y)}, ${when(y.closedAt)}`, y.result)),
      ACTIVITY,
      `${whole ? 'From every trade the exchange still lists.' : 'Only trades that began in the last 7 days.'} Fees and funding inside.`,
    );
  }
  if (/\bwin ?rate\b|\bhow (often|many)\b.*\b(win|won|lose|lost|trades?)\b/.test(t) && s !== 'unknown') {
    const gone = past(plug, s);
    if (gone.no) return gone.no;
    const of = gone.all,
      won = sum(of.map((d) => d.won)),
      n = won + sum(of.map((d) => d.lost));
    return (
      (n ? null : notPast(plug)) ??
      say(n ? `You won ${won} of ${some(n, 'trade')}${time}` : `No trade of yours ended${time}`, linesOf(of), ACTIVITY, BOOKED)
    );
  }
  if (/\b(which|what|where)\b.*\b(made|make|earn\w*|brought|cost|costs|lost|lose)\b.*\bmost\b/.test(t) && s !== 'unknown') {
    const gone = past(plug, s);
    if (gone.no) return gone.no;
    const bad = /\b(cost|costs|lost|lose)\b/.test(t),
      by = new Map<string, Dec>();
    for (const { market, made } of gone.all.flatMap((d) => d.markets ?? []))
      if (made !== undefined) by.set(b(market), add(by.get(b(market)) ?? '0', made));
    const all = [...by]
        .filter(([, v]) => cmp(v, '0') * (bad ? -1 : 1) > 0)
        .sort((x, y) => cmp(x[1], y[1]) * (bad ? 1 : -1))
        .slice(0, 5),
      f = all[0];
    return (
      (f ? null : notPast(plug)) ??
      say(
        f
          ? `${f[0]} ${bad ? 'cost' : 'made'} you most${time}: ${usd(f[1])}`
          : `No coin ${bad ? 'cost you money' : 'made you money'}${time}`,
        all.map(([w, v]) => gain(`${w} trades`, v)),
        ACTIVITY,
        BOOKED,
      )
    );
  }
  const open = [...someRead(plug.positions.read())].sort((x, y) => cmp(y.profit, x.profit));
  if (/\bleverage\b/.test(t) && !/\b(change|set|can|max\w*|most)\b/.test(t)) {
    // How much stands on borrowed money moves with both, so one of before is no answer either.
    const no = noTrades(plug) ?? notNow(plug, plug.positions, plug.account);
    if (no) return no;
    const held = accountAmount(known(plug.account.read()), 'equity'),
      v = tot(open.map((p) => p.value));
    return say(
      open.length
        ? held && isDec(held) && cmp(held, '0') > 0
          ? leverageTitle(v, held)
          : 'What lies in trading isn’t known now'
        : noOpen(plug).title,
      upTo(
        MOST,
        [...open].sort((x, y) => cmp(y.leverage, x.leverage)),
        (p) => says(`${b(p.market)} ${p.side}, ${usd(p.value, false)}`, `${p.leverage}×`),
        (more, rest) => says(`${more} trades`, usd(tot(rest.map((p) => p.value)), false)),
      ).concat(open.length ? [] : noOpen(plug).lines),
      ['Upcoming', { k: 'next' }],
      open.length ? undefined : noOpen(plug).foot,
    );
  }
  if (
    (/\b(open )?(trades?|positions?)\b/.test(t) || /^(my |what is my |open )?(open )?(pnl|p&l|profit)$/.test(t)) &&
    !/\b(stops?|protect\w*|liquidat\w*|closed|ended|fees?|funding|history|last|why|how (much|do|did|are|is))\b/.test(t) &&
    !s
  ) {
    const no = noTrades(plug);
    if (no) return no;
    const down = /\b(los\w+|worst|down|red|bad)\b/.test(t),
      up = /\b(winn?\w*|best|up|green|good|profit\w*)\b/.test(t),
      of = down ? open.filter((p) => cmp(p.profit, '0') < 0).reverse() : up ? open.filter((p) => cmp(p.profit, '0') > 0) : open,
      v = tot(of.map(madeInCents)),
      unsure = of.length ? null : notSure('trades', plug.positions);
    if (unsure) return unsure;
    // What a trade made when it was read last stands with its time, and never as what it makes now.
    const at = oldSince(plug.positions),
      none = of.length ? null : noOpen(plug, undefined, down ? 'losing' : up ? 'winning' : 'open'),
      sum = `${some(of.length, down ? 'losing trade' : up ? 'winning trade' : 'open trade')}, ${usd(v)} together`;
    return say(
      of.length ? (at === null ? sum : `${hadWords(at, 'Your trades')}: ${sum}`) : none!.title,
      upTo(
        MOST,
        of,
        (p) => gain(`${b(p.market)} ${p.side} ${p.leverage}×`, madeInCents(p)),
        (more, rest) => gain(`${more} trades`, tot(rest.map(madeInCents))),
      ).concat(none?.lines ?? []),
      ['Upcoming', { k: 'next' }],
      none ? none.foot : at === null ? undefined : 'What they make or lose now can’t be confirmed. We keep checking.',
    );
  }
  if (/\borders?\b/.test(t) && !/\b(refus\w*|fail\w*|reject\w*|cancel\w*|why|not)\b/.test(t)) {
    const { orders, scheduled, sizes, doubt, lines, missing } = ordersIn(plug);
    if (missing && !scheduled) return missing;
    const count = orders.length + scheduled;
    const title =
      scheduled || doubt
        ? count
          ? `${some(count, 'order')} open`
          : 'Your open orders aren’t all known now'
        : count
          ? `${some(count, 'order')} ${count === 1 ? 'waits' : 'wait'} for a price`
          : 'No order waits';
    const room = roomFor(MOST, [orders.length, ...sizes]);
    return say(title, lines(room[0]!, room.slice(1)), ['Upcoming', { k: 'next' }], doubt);
  }
  if (/\balerts?\b/.test(t)) {
    const no = notRead('alerts', plug.daily?.alerts) ?? (plug.daily?.alerts && notSure('alerts', plug.daily.alerts));
    if (no) return no;
    const all = (known(plug.daily?.alerts.read())?.list ?? []).filter((x) => x.state === 'watching' || x.state === 'blind' || isOpen(x));
    return say(
      all.some((x) => x.state === 'blind')
        ? 'Some alerts can’t watch right now'
        : all.length
          ? `${some(all.length, 'alert')} ${all.length === 1 ? 'waits' : 'wait'}`
          : 'No alert waits',
      upTo(
        MOST,
        all,
        (x) =>
          says(
            b(x.market),
            x.state === 'blind' || isOpen(x)
              ? alertStateLabel(x)
              : x.on
                ? goesSays(x.on)
                : priced(marketsBy(plug).get(x.market) ?? null, x.price),
          ),
        (more) => says(`${more} alerts`, ''),
      ),
      ['Upcoming', { k: 'next' }],
    );
  }
  return null;
}
const dayName = (at: number): string => dateWords(at, { weekday: 'long', day: 'numeric', month: 'short' });
/** A day as the calendar on Activity books it: trades that ended, funding and fees. */
function days(plug: Plug, t: string): Asked | null {
  const own = /\b(i|my|me)\b|^what happened\b/.test(t),
    booked = pastOf(plug);
  if (!booked) return null;
  const which = /\b(best|worst|biggest|greatest) (losing |winning |red |green )?(day|week|month)\b/.exec(t),
    s = spanOf(which ? t.replace(which[0], '') : t, Date.now());
  if (which && !/\b(coins?|stocks?|btc|market|for)\b/.test(t)) {
    if (s === 'unknown') return null;
    const bad = which[1] === 'worst' || /losing|red/.test(which[2] ?? '') || /\bloss\b/.test(t),
      by = which[3] as 'day' | 'week' | 'month',
      gone = pastIn(
        by === 'day' ? booked : plug.money?.days?.('ALL', by),
        (d) => (!s || (d.at >= s.from && d.at < s.to)) && (Number(d.booked) || d.missingFees),
      );
    if (gone.no) return gone.no;
    // What a day came to without one of its fees can't be put in order with the others.
    const sure = gone.all.filter((d) => !d.missingFees),
      unsure = gone.all.length - sure.length,
      f = [...sure].sort((x, y) => (Number(y.booked) - Number(x.booked)) * (bad ? -1 : 1))[0];
    if (!f)
      return unsure
        ? say(
            `Your ${bad ? 'worst' : 'best'} ${by}${s ? ` ${s.words}` : ''} isn’t known`,
            [says('Network fees not known', String(missingFees(gone.all)))],
            ACTIVITY,
            BOOKED,
          )
        : null;
    const name =
      by === 'day' ? dayName(f.at) : by === 'week' ? `The week from ${day(f.at)}` : dateWords(f.at, { month: 'long', year: 'numeric' });
    return say(
      `${name} was your ${bad ? 'worst' : 'best'} ${by}${s ? ` ${s.words}` : ''}, ${usd(f.cents)}`,
      [...linesOf([f]), ...(unsure ? [says('Not compared, a network fee isn’t known', some(unsure, by))] : [])],
      ACTIVITY,
      BOOKED,
    );
  }
  if (
    !own ||
    !s ||
    s === 'unknown' ||
    (!EARN.test(t) && !/\bhow (did|have|was)\b|\bwhat (happened|did i do)\b/.test(t)) ||
    (s.back === 'day' && !/\btrad/.test(t))
  )
    return null;
  // Unread, it says so: "I can't answer that yet" would be about the question, which is a good one (#22412).
  const read = pastIn(booked);
  if (read.no) return read.no;
  if (!read.all.length) return null;
  const of = read.all.filter((d) => d.at >= s.from && d.at < s.to);
  if (!of.length) return notPast(plug) ?? say(`Nothing was booked ${s.words}`, [], ACTIVITY, BOOKED);
  // As on Activity: without one of the fees it is a subtotal, and never written as what the time came to.
  if (missingFees(of)) {
    const part = knownSubtotal(madeIn(of));
    return say(
      part === null ? `Your result ${s.words} isn’t known` : `Known subtotal ${s.words}: ${subtotal(part)}`,
      linesOf(of),
      ACTIVITY,
      BOOKED,
    );
  }
  const v = tot(of.map((d) => d.cents)),
    n = of.length;
  return {
    ...say(
      `Your trades ${cmp(v, '0') < 0 ? 'lost' : 'made'} ${usd(abs(v), false)} ${s.words}, costs inside`,
      linesOf(of),
      ACTIVITY,
      BOOKED,
    ),
    ...(n > 1 && n < 63
      ? {
          days: of.map((d) => ({
            words: n > 8 ? String(new Date(d.at).getDate()) : dateWords(d.at, { weekday: 'short' }),
            amount: Number(d.booked) ? d.cents : null,
          })),
        }
      : {}),
  };
}
/** "How much did I make in all": the same figure as on the page with everything. */
function everMade(plug: Plug, t: string): Asked | null {
  if (
    !/\b(all[- ]time|ever|in total|overall|altogether|in all|lifetime|since i (started|began|joined))\b/.test(t) ||
    !/\b(i|my|me)\b/.test(t) ||
    !EARN.test(t)
  )
    return null;
  const r = known(plug.money?.results('ALL').read());
  if (!r) return null;
  const [closed, open, coins, funding, fees] = centsTo(
    [r.closed, sub(r.openNow, r.openBefore), r.coins, r.funding, r.fees],
    nearest(r.total),
  );
  return say(
    `You ${cmp(r.total, '0') < 0 ? 'lost' : 'made'} ${usd(abs(r.total), false)} since ${day(r.since)}`,
    [
      ...endedOf(r.won + r.lost, r.won, usd(closed!)),
      gain('Your open trades', open!),
      gain('Your coins', coins!),
      gain('Funding', funding!),
      gain('Fees', fees!),
    ],
    ACTIVITY,
  );
}
/** "When is the next funding", "what does funding cost me a day". */
function funding(plug: Plug, t: string): Asked | null {
  if (!/\bfunding\b/.test(t) || !/\bnext\b|^when\b|\b(a|per|every|each) day\b|\bhow long\b/.test(t)) return null;
  const no = noTrades(plug);
  if (no) return no;
  const open = known(plug.positions.read()) ?? [],
    all = open.flatMap((p) => (p.carry ? [{ p, c: p.carry }] : [])).sort((x, y) => Math.abs(Number(y.c.day)) - Math.abs(Number(x.c.day)));
  const unsure = all.length ? null : notSure('trades', plug.positions);
  if (unsure) return unsure;
  if (!all.length)
    return say(
      open.length ? 'When the next funding comes isn’t known now' : `No funding is coming: ${uncapital(noOpen(plug).title)}`,
      open.length ? [] : noOpen(plug).lines,
      ['Upcoming', { k: 'next' }],
      open.length ? '' : noOpen(plug).foot,
    );
  const daily = /\bday\b/.test(t) && !/\bnext\b/.test(t),
    next = Math.min(...all.map((x) => x.c.next)),
    v = tot(all.map((x) => (daily ? x.c.day : x.c.amount)));
  return say(
    daily
      ? `Funding ${cmp(v, '0') < 0 ? 'costs' : 'brings'} you ${usd(abs(v), false)} a day, at the rate of now`
      : `The next funding is in ${long(next - Date.now())}, ${usd(v)}`,
    upTo(
      MOST,
      all,
      (x) => gain(`${baseOf(plug, x.p.market)} ${x.p.side}`, daily ? x.c.day : x.c.amount),
      (more, rest) => gain(`${more} trades`, tot(rest.map((x) => (daily ? x.c.day : x.c.amount)))),
    ),
    ['Upcoming', { k: 'next' }],
  );
}
/** "Can I walk away?": the same answer as on the desk, with the one page that helps most. */
export const asksToWalk = (t: string): boolean =>
  /\b(can|could|may|should|safe|ok|okay)\b/i.test(t) &&
  /\b(walk away|(leave|let) (it|them|this|that|everything|my \w+)\b.*\b(alone|open|be|run)|go to (sleep|bed)|log off|close (my|the) (laptop|computer|page|tab|app|browser))\b/i.test(
    t,
  );
function walkAway(plug: Plug, t: string): Asked | null {
  if (!asksToWalk(t) && !asksToLeave(t)) return null;
  const source = plug.walkAway ?? plug.leaving,
    no = notRead('trades', source),
    l = known(source?.read()),
    first = needs(plug)[0],
    next: readonly [string, Page] = first ? [first.act, first.page] : ['Upcoming', { k: 'next' }];
  if (!l) return no;
  const old = notNow(plug, source, plug.positions, plug.orders);
  if (old) return old;
  const w = l.walk;
  if (!w) return read('Your account is still being read', [l.words], next, MINE);
  // What goes on without them is said beside the verdict, or "nothing is open" would stand there alone.
  const beside = alsoWords(alsoIn(plug));
  const fix = w.fix?.do === 'protect' && w.fix.stop !== 'keep' && w.fix.stop !== 'none' && w.fix.stop !== 'entry' ? w.fix : null,
    to = fix && leadsTo(plug, fix.market, fix),
    fixPos = fix ? positionsWithExits(plug.positions.read())?.find((p) => p.market === fix.market) : undefined;
  const ready = plug.mode === 'watching' ? undefined : w.ready;
  return read(
    w.words,
    [w.line, ...(w.ahead ? [w.ahead] : []), ...(beside && !beside.includes(w.line) ? [beside] : [])],
    ready
      ? [leaveTitle(ready), { k: 'leave' }]
      : fix
        ? [
            to?.covers ? `Cover all of ${baseOf(plug, fix.market)}` : `Set a ${stopNoun(fixPos?.side)} for ${baseOf(plug, fix.market)}`,
            to!.page,
          ]
        : next,
    'For the next 24 hours, from your own account as it is now.',
  );
}
/** The safe money, for that answer. `short`: what is missing, in the words of "Am I safe?". `unread`: nobody can say, so there is no all-clear. */
function safeIn(plug: Plug): { readonly short: string | null; readonly unread: string | null } {
  const now = plug.safeMoney?.status.read(),
    said = now?.is === 'known' ? safeAgainst(now.value) : null;
  if (!now || said === '') return { short: null, unread: null };
  if (said !== null) return { short: `${said}.`, unread: null };
  const reads = now.is === 'loading' || ('value' in now && now.value.coming);
  return { short: null, unread: `Your safe money ${reads ? 'is still being read' : 'can’t be read right now'}` };
}
/** The ideas that ended by themselves, as long as Home speaks of them: their money waits there for one press. Null: there is none. */
function endedIn(plug: Plug): string | null {
  const also = alsoIn(plug),
    gone = also ? endedNow(also, known(plug.alone?.settled?.read()) ?? []) : [];
  if (gone.length > 1) return `${gone.length} of your ideas ended by themselves. Home shows what waits in their accounts.`;
  if (!gone[0]) return null;
  const { name, coin, ...one } = gone[0],
    lies = liesIn(one);
  return `“${name}” on ${coin} ended. ${lies === null ? 'Its balance can’t be read right now.' : `${cash(lies)} is still in its account.`}`;
}
/** What of all that trades by itself keeps anybody from saying that nothing needs them. Null: nothing does. */
function besideIn(plug: Plug): { readonly needs: boolean; readonly words: string } | null {
  const also = alsoIn(plug),
    walk = walkBeside({ is: 'go', words: '', line: '', fix: null }, also);
  if (walk?.is === 'go') return null;
  return walk ? { needs: walk.is === 'not yet', words: walk.line } : { needs: false, words: doubtsOf(also).join(' ') };
}
/** "What can hurt me?": the lines that stand on Home, the most pressing first. What nobody can press away (a market that is closed now) is said as well. */
function whatNeeds(plug: Plug, t: string): Asked | null {
  if (!asksSafe(t)) return null;
  const no = notRead('trades', plug.dangers) ?? notNow(plug, plug.dangers, plug.positions, plug.orders);
  if (no) return no;
  const all = needs(plug),
    safe = safeIn(plug),
    ended = endedIn(plug),
    beside = besideIn(plug),
    idea = [beside?.words, ended].filter((words): words is string => !!words),
    // Where it costs nothing, or nobody knows what, Home's own words follow as a sentence: a whole order beside a row would be cut off on a phone.
    line = (n: Need): string => `${n.words}${n.cost ? ': ' : '. '}${costOf(n).replace(/\.$/, '')}.`,
    rest = (known(plug.dangers.read()) ?? []).filter((d) => !(d.fix && d.market) && !d.draft && !leftFor(plug).isLeft(d)),
    other = rest.filter((d) => d.kind !== 'stop' && d.kind !== 'slip').map((d) => plain(d.words)),
    page: readonly [string, Page] = all[0]
      ? [all[0].act, all[0].page]
      : !other.length && (safe.short ?? safe.unread)
        ? ['Open Money', { k: 'money' }]
        : ['Upcoming', { k: 'next' }],
    /** `kept`: a sentence that stands last and is never one of those that are only counted. */
    five = (title: string, words: readonly string[], kept: string | null = null, foot = MINE): Asked => {
      const last = kept ? [kept] : [],
        room = 5 - last.length,
        cut = words.length + last.length > 6;
      return read(title, cut ? [...words.slice(0, room), ...last, `And ${words.length - room} more.`] : [...words, ...last], page, foot);
    };
  if (other.length) {
    const first = all.filter((n) => n.page.k === 'exit'),
      then = all.filter((n) => n.page.k !== 'exit'),
      words = [...first.map(line), ...other, ...then.map(line), ...idea],
      count = words.length + (safe.short ? 1 : 0);
    return five(count === 1 ? 'One thing to know' : `${count} things to know`, words, safe.short);
  }
  if (safe.short && all.length) return five(`${all.length + 1} items to review`, [...all.map(line), ...idea], safe.short);
  // What the stops would cost needs nobody, so it comes after what does.
  const costs = rest.map((d) => plain(d.words));
  if (safe.short) return five('1 item to review', [safe.short, ...idea, ...costs]);
  if (safe.unread && !all.length)
    return five(safe.unread, [...idea, ...costs], null, 'So nobody can say whether it is short. Try again in a moment.');
  if (!all.length && beside)
    return five(beside.needs ? '1 item to review' : 'Nobody can say right now whether something needs you', [...idea, ...costs]);
  if (!all.length && ended)
    return five(
      ended.startsWith('“') ? 'An idea of yours ended' : 'Ideas of yours ended',
      [ended, ...costs],
      null,
      'Home has the press that brings its money back.',
    );
  // An order can lie ready there, so nobody gives an all-clear before that list was read.
  const unheard = all.length || !plug.waits ? null : notRead('waiting orders', plug.waits);
  if (unheard) return unheard;
  if (!all.length && rest.length) {
    return five('Only what your stop losses would cost', costs);
  }
  const title = all.length ? `${all.length} ${all.length === 1 ? 'item' : 'items'} to review` : 'Nothing of yours needs you now';
  if (all.some((n) => !n.cost)) return five(title, [...all.map(line), ...idea]);
  return say(
    title,
    [...all.slice(0, 5 - idea.length).map((n) => says(n.words, costOf(n))), ...idea.map((words) => says(words, ''))],
    page,
    MINE,
  );
}
/** "What comes next": the lines of the card on Home, the soonest first, with its own prices and amounts. */
function whatNext(plug: Plug, t: string): Asked | null {
  if (!asksNext(t)) return null;
  const all = soon(plug),
    page = ['Upcoming', { k: 'next' }] as const,
    waits = waitingFor(plug, true),
    state = whyNow(waits);
  if (!all.length) return say(state, [], page, '');
  const markets = marketsBy(plug),
    quotes = known(plug.quotes.read()),
    far = (x: Soon): string | null => {
      const mark = x.market ? quotes?.[x.market]?.mark : undefined,
        away = mark && x.at ? farTold(mark, x.at, markets.get(x.market!)?.priceStep(x.at) ?? '0.01') : null;
      return away && `${away} away`;
    },
    when = (x: Soon): string | null => {
      if (x.late) return 'late';
      if (x.until) return leftWords(x.until - Date.now());
      if (!x.at || !x.market) return null;
      const m = markets.get(x.market);
      return `at ${m ? waitsAt(m, x.at) : x.at}`;
    },
    // Lines that are there say nothing of a source that wasn't read.
    part = state === waits.none ? guardsUnread(plug) : state;
  return say(
    all.length === 1 ? 'One thing comes by itself' : `${all.length} things come by themselves`,
    all.slice(0, 5).map((x) => says(x.name, [when(x), broughtWords(x, x.brings) || far(x)].filter(Boolean).join(', '))),
    page,
    [all.length > 5 ? 'These are the next 5.' : '', part ? `${part} There may be more.` : MINE].filter(Boolean).join(' '),
  );
}
/** What goes on beside the trades of the account: an idea, an order in their own wallet, a payment that repeats. */
const alsoIn = (plug: Plug): Also => alsoNow(plug.also?.read());
const ideaOf = (all: Also['ideas'], one: Also['ideas'][number]): string =>
  one.run.what === 'copy'
    ? all.filter(({ run }) => run.what === 'copy').length > 1
      ? one.run.name
      : 'Your copied trader'
    : `${all.length > 1 && all.some((x) => x !== one && x.run.coin === one.run.coin) ? `${one.run.name}, on` : 'Your idea on'} ${one.run.coin}`;
/** What an idea holds is no trade of the account, and stands in no list of those. */
const holdsNow = ({ run }: Also['ideas'][number]): string =>
  run.leaving
    ? 'its last order has no answer yet'
    : run.holds === null
      ? 'what it holds isn’t known now'
      : run.holds.length
        ? `holds ${run.holds.map((h) => `${many(h.size)} ${h.coin} ${h.side}`).join(', ')}`
        : 'holds nothing now';
const THEIR_OWN = 'Ideas and copies have margin of their own and can be liquidated too.';
const uncapital = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);
/** "You have no open trade", as far as it is true: an idea can hold one, and until that was read nobody says that there is none. */
function noOpen(
  plug: Plug,
  a?: Asset,
  kind: 'open' | 'losing' | 'winning' = 'open',
): { readonly none: boolean; readonly title: string; readonly lines: readonly Line[]; readonly foot: string } {
  const also = alsoIn(plug),
    coin = coinAt(a),
    where = a ? ` in ${nameOf(a)}` : '',
    of = holdersOf(also, coin);
  const none = holdsNone(also, coin);
  return {
    none,
    title: `You have no ${kind} trade${none ? '' : ' of your own'}${where}`,
    lines: of.map((one) => says(ideaOf(of, one), holdsNow(one))),
    foot: doubtsOf(also).join(' '),
  };
}
/**
 * Each order list answers separately. Keep a place for each, even if one fills the answer on its own.
 * An old reading can't establish today's count.
 */
function ordersIn(plug: Plug) {
  const missing = notRead('orders', plug.orders) ?? notSure('orders', plug.orders);
  const orders = missing ? [] : [...someRead(plug.orders.read())].filter((o) => o.role !== 'stop' && o.role !== 'target');
  const { groups, count, sizes, doubts } = scheduledOrders(plug);
  const doubt =
    [...doubts, missing?.title]
      .filter(Boolean)
      .map((words) => `${words}.`)
      .join(' ') || undefined;
  const by = marketsBy(plug);
  const lines = (ordinary: number, room: readonly number[]) => [
    ...upTo(
      ordinary,
      orders,
      (o) => says(`${waitingOrder(o)} ${baseOf(plug, o.market)}`, `at ${priced(by.get(o.market) ?? null, o.trigger ?? o.price)}`),
      (more) => says(`${more} orders`, 'wait'),
    ),
    ...groups.flatMap(({ current, label }, i) =>
      upTo(
        room[i]!,
        current,
        (o) => {
          const { title, progress } = scheduleWords(o, baseOf(plug, o.market));
          return says(title, progress);
        },
        (more) => says(`${more} ${label}`, ''),
      ),
    ),
  ];
  return { orders, scheduled: count, sizes, lines, doubt, missing };
}
/** Whether they ask for everything that is open, and not for the trades, the orders or the alerts alone. */
export const asksOpen = (t: string): boolean =>
  /\b(what|anything|something|everything|all)\b.*\b(open|running|going on)\b/.test(t) &&
  (/\b(i|my|me|mine|we)\b/.test(t) ||
    /^(what|anything|everything)( else)?( is|'s)? ?(still |all )?(open|running)( (right )?now| today)?$/.test(t)) &&
  !/\b(trades?|positions?|orders?|alerts?|markets?|exchanges?|stocks?|profit|account|interest|why|when|if)\b/.test(t);
/** "What do I have open": every trade, order, idea and payment of theirs that isn't over, wherever it lies. */
function whatOpen(plug: Plug, t: string): Asked | null {
  if (!asksOpen(t)) return null;
  const { orders, scheduled, sizes, lines, doubt, missing } = ordersIn(plug);
  const no = noTrades(plug) ?? notNow(plug, plug.positions);
  if (no && !scheduled) return no;
  if (missing && !scheduled) return notNow(plug, plug.orders) ?? missing;
  const trades = no ? [] : [...someRead(plug.positions.read())].sort((x, y) => cmp(y.value, x.value)),
    also = alsoIn(plug),
    { ideas, orders: wallet, pays } = also,
    orderCount = orders.length + scheduled + wallet.length,
    count = [
      trades.length && some(trades.length, 'trade'),
      ideas.length && countOf(ideas.map(({ run }) => run)),
      orderCount && some(orderCount, 'order'),
      pays.length && some(pays.length, 'repeated payment'),
    ].filter((one): one is string => !!one),
    dark = [...doubtsOf(also), ...(doubt ? [doubt] : []), ...(no ? [`${no.title}.`] : [])],
    room = roomFor(MOST, [trades.length, ideas.length, orders.length, wallet.length, pays.length, ...sizes]);
  return say(
    count.length
      ? `You have ${count.length > 1 ? `${count.slice(0, -1).join(', ')} and ${count.at(-1)!}` : count[0]!} open`
      : dark.length
        ? 'What you have open isn’t all known now'
        : 'Nothing of yours is open',
    [
      ...upTo(
        room[0]!,
        trades,
        (p) => gain(`${baseOf(plug, p.market)} ${p.side} ${p.leverage}×`, madeInCents(p)),
        (more, rest) => gain(`${more} trades`, tot(rest.map(madeInCents))),
      ),
      ...upTo(
        room[1]!,
        ideas,
        (one) => says(ideaOf(ideas, one), one.run.state === 'over' ? `stopped, ${holdsNow(one)}` : holdsNow(one)),
        (more, rest) =>
          says(
            `${more} ${sortsOf(rest.map(({ run }) => run))}`,
            rest.every(({ run }) => tradesItself(run)) ? 'trade by themselves' : 'not all of them trade',
          ),
      ),
      ...lines(room[2]!, room.slice(5)),
      ...upTo(
        room[3]!,
        wallet,
        (x) => says(walletOrder(x, false), underOf(x)),
        (more) => says(`${more} orders from your wallet`, 'wait'),
      ),
      ...upTo(
        room[4]!,
        pays,
        (x) => {
          const next = x.each?.find((one) => one.at > Date.now());
          return says(
            `${usd(x.amount, false)} to ${withOf(x)} ${x.every ? EVERY[x.every] : 'again and again'}`,
            next ? `next on ${fullDay(next.at)}` : 'goes on',
          );
        },
        (more) => says(`${more} payments`, 'repeat'),
      ),
    ],
    ['Upcoming', { k: 'next' }],
    dark.length ? dark.join(' ') : MINE,
  );
}
/** The account's trading lot is the only one that can be sold by a stop. A wallet or a transfer of the same coin stays separate. */
function riskOfCoins(plug: Plug, lying: readonly Holding[]) {
  const read = plug.owned?.read(),
    owned = coinsWithStops(read),
    markets = plug.markets.read(),
    guarded: { asset: string; change: Dec; fees: boolean }[] = [],
    loose: Line[] = [],
    bare: Holding[] = [];
  for (const h of lying) {
    if (h.where !== 'trading' || h.onItsWay) {
      bare.push(h);
      continue;
    }
    const x = owned?.find((o) => o.asset === h.asset),
      name = `${h.asset} in trading`;
    if (
      !x &&
      read?.is === 'known' &&
      markets.is === 'known' &&
      !markets.value.some((m) => m.kind === 'spot' && m.base === h.asset && m.quote === 'USDC')
    ) {
      bare.push(h);
    } else if (!x || x.stopsRead !== 'known' || cmp(x.size, h.amount) !== 0) {
      loose.push(says(name, 'its stop loss can’t be confirmed'));
    } else if (!x.stop) {
      if (x.failed) loose.push(says(name, 'its stop loss fired but didn’t sell'));
      else bare.push(h);
    } else if (!forAll(x.stop)) {
      loose.push(says(name, 'its stop loss doesn’t sell all of it'));
    } else if (h.value === null || x.value === null || cmp(x.value, h.value) !== 0) {
      loose.push(says(name, 'what its stop loss costs isn’t known'));
    } else {
      const sale = coinAtStops(x);
      if (!sale || cmp(sale.change, '0') > 0) loose.push(says(name, 'what its stop losses sell isn’t confirmed'));
      else guarded.push({ asset: x.asset, ...sale });
    }
  }
  return { guarded, loose, bare };
}

export const asksRisk = (text: string): boolean =>
  /\b(how much|what)\b.*\b((can|could|might|would|do) i|(can|could|might|would) my [\w-]+( (trades?|positions?|long|short))?) (still |\w+ly )?(lose|risk)\b(?!.*\bif\b)|\b(my|total|at) risk\b|\bam i risking\b|\bworst case\b|\bif (all |every |my )+stops? (fires?|hits?|get hit)\b|\bmax(imum)? loss\b|\bhow (risky|safe|much risk)\b/i.test(
    text,
  );
/** What some lines come to, each in the cents it is written in. */
const loseInAll = (all: readonly { change: Dec }[]): Dec => tot(all.map((x) => noBetter(x.change)));
/** "How much can I lose": from now on, to every stop. Each part counts in whole cents, or the sum over the lines would be a cent beside them. */
function couldLose(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (!asksRisk(t)) return null;
  const no = noTrades(plug);
  if (no) return no;
  const positions = plug.positions.read(),
    all = (positionsWithExits(positions) ?? []).filter((p) => !a || a.markets.includes(p.market)),
    holdings = plug.holdings.read(),
    dangers = plug.dangers?.read(),
    gaps = plug.money?.gaps?.read(),
    also = alsoIn(plug),
    missing: string[] =
      gaps?.is === 'known'
        ? gaps.value
            .filter((g) => !g.aside && !(g.id === 'ideas' && also.ideasUnread) && !g.id.startsWith('leaves-') && mayHold(g, a?.symbol))
            .map((g) => g.words)
        : gaps
          ? ['Some balances can’t be checked']
          : [],
    unsafe: Line[] = [],
    account = known(plug.account.read()) ?? null,
    held: (AtStops & { p: Position })[] = [],
    doubts = doubtsOf(also),
    // Of one coin only what is held of it counts: what an idea may still buy is no trade in it yet.
    ideas = (a ? holdersOf(also, coinAt(a)) : also.ideas).map((one) => (one.most === null ? one : { ...one, most: nearest(one.most) })),
    ideasLose = ideas.length ? ideasMost({ ideas }) : null,
    unpricedStops: Position[] = [],
    partly: Position[] = [],
    bare: Position[] = [],
    dark: Position[] = [],
    firing: { p: Position; goes: string }[] = [];
  for (const p of all) {
    const c = stopRisk(p, dangers);
    if (c.is === 'whole') {
      const there = atStops(p, dangers, rateOf(account, p));
      if (there?.makes && cmp(there.makes, '0') <= 0) held.push({ p, ...there });
      else unpricedStops.push(p);
    } else if (c.is === 'unsafe') unsafe.push(says(c.why, 'loss not confirmed'));
    else if (c.is === 'none') bare.push(p);
    else if (c.is === 'unread') dark.push(p);
    else if (c.is === 'fired') firing.push({ p, goes: stillGoes({ side: p.side, fired: p.fired! }, baseOf(plug, p.market), many) });
    else partly.push(p);
  }
  const v = allAtStops(held, true)!,
    lying = countedIn(holdings.is === 'known' ? holdings.value : []).filter(
      (h) => h.asset !== 'USDC' && cmp(h.amount, '0') > 0 && (!a || h.asset === a.symbol),
    ),
    { guarded, loose: unconfirmed, bare: owned } = riskOfCoins(plug, lying),
    priced = owned.flatMap((h) => inCents(h) ?? []),
    coins = priced.length ? tot(priced) : null,
    lost = loseInAll(guarded),
    theirs = guarded.length === 1 ? guarded[0]!.asset : 'coins';
  missing.push(...doubts);
  if (!all.length) {
    const unsure = notSure('trades', plug.positions) ?? (missing.length ? null : noCoins(plug));
    if (unsure) return unsure;
  }
  if (holdings.is !== 'known') unconfirmed.push(says('Your coins', 'not counted, balance unconfirmed'));
  /** The first of which one press covers the rest. */
  const rest = partly.map((p) => ({ market: p.market, draft: coverAll(p) })).find((x) => x.draft);

  const mine = a ? `Your ${a.symbol} trade` : 'Your trades',
    /** The trades to their exits, and each idea until it stops itself: one figure, only where both are known in full. */
    together = ideasLose !== null && held.length === all.length && !unsafe.length && !doubts.length ? add(abs(v), ideasLose) : null,
    theirIdeas = yoursOf(ideas.map(({ run }) => run)),
    /** An amount for the trades alone says so where something else can lose as well. */
    alone = ideas.length || doubts.length ? `, without ${ideas.length ? theirIdeas : 'automated trading'}` : '',
    title =
      together !== null
        ? `From now, ${all.length ? `${all.length === 1 ? 'your trade' : 'your trades'} and ` : ''}${theirIdeas} can lose about ${usd(together, false)} today`
        : !all.length && (ideas.length || (doubts.length && !guarded.length && !owned.length))
          ? 'What you could lose isn’t all known right now'
          : !all.length
            ? guarded.length
              ? `From now, your ${theirs} can lose about ${usd(abs(lost), false)} at ${guarded.length === 1 ? 'its stop loss' : 'their stop losses'}${alone}`
              : unconfirmed.length || (missing.length && !owned.length)
                ? `What your ${a?.symbol ?? 'coins'} could lose isn’t known right now`
                : owned.length
                  ? a
                    ? `The ${a.symbol} you own has no stop loss`
                    : 'Your coins have no stop loss'
                  : `You have no open trade${a ? ` in ${nameOf(a)}` : ''} that can lose`
            : held.length
              ? `From now, ${held.length < all.length ? `${held.length} of your ${all.length} trades` : a ? `your ${a.symbol} trade` : 'your trades'} can lose about ${usd(abs(v), false)} at ${held.length === 1 ? `the ${stopNoun(held[0]!.p.side)}` : `their stop losses`}${alone}`
              : unsafe.length || unpricedStops.length
                ? `What your stop losses cost isn’t known right now`
                : dark.length
                  ? `${mine.replace(/ trades?$/, '')} ${dark.length === 1 ? stopNoun(dark[0]!.side) : 'stop losses'} can’t be read right now`
                  : all.length === 1 && firing[0]
                    ? `Your ${baseOf(plug, all[0]!.market)} ${stopNoun(all[0]!.side)} fired, ${firing[0].goes}`
                    : all.length === 1 && partly[0] && currentStop(partly[0]).is === 'late'
                      ? `Your ${baseOf(plug, partly[0].market)} ${partly[0].side} would be liquidated before its ${stopNoun(partly[0].side)}`
                      : all.length === 1
                        ? `Your ${baseOf(plug, all[0]!.market)} ${all[0]!.side} has ${partly.length ? `a ${stopNoun(all[0]!.side)} that doesn’t close all of it` : `no ${stopNoun(all[0]!.side)}`}`
                        : `None of your trades has a stop loss${firing.length ? ' to count on' : partly.length ? ' that closes all of it' : ''}`;
  const lose = held.sort((x, y) => cmp(x.makes!, y.makes!)),
    /** What nobody can count on: each by itself, or, where there is no room, how many they are. */ loose: readonly Line[] = [
      ...ideas.filter((one) => one.most === null).map((one) => says(ideaOf(ideas, one), 'what it can lose isn’t known')),
      ...unsafe,
      ...unpricedStops.map((p) => says(`${baseOf(plug, p.market)} ${p.side}`, `what its ${stopNoun(p.side)} costs isn’t known`)),
      ...dark.map((p) => says(`${baseOf(plug, p.market)} ${p.side}`, `its ${stopNoun(p.side)} can’t be read`)),
      ...firing.map(({ p, goes }): Line => ({
        words: `${baseOf(plug, p.market)} ${p.side}, its ${stopNoun(p.side)} fired`,
        text: goes,
        good: false,
      })),
      ...partly.map((p): Line => ({
        words: `${baseOf(plug, p.market)} ${p.side}`,
        text: ((c) =>
          c.is === 'part'
            ? `${openPart(c, p.size, baseOf(plug, p.market), many)} has no ${stopNoun(p.side)}`
            : `would be liquidated before its ${stopNoun(p.side)}`)(currentStop(p)),
        good: false,
      })),
      // a price can fall to nothing and no further, and rise without end
      ...bare.map((p): Line => ({
        words: `${baseOf(plug, p.market)} ${p.side} has no ${stopNoun(p.side)}`,
        text: p.side === 'long' ? `up to ${usd(p.value, false)}` : 'no limit',
        good: false,
      })),
    ],
    last = [
      ...(owned.length
        ? [
            says(
              a
                ? `The ${a.symbol} ${guarded.length || unconfirmed.length ? 'outside trading' : 'you own'} has no stop loss`
                : `Your ${guarded.length || unconfirmed.length ? 'other ' : ''}coins have no stop loss, worth`,
              coins === null ? 'not known' : priced.length < owned.length ? `${usd(coins, false)} counted` : usd(coins, false),
            ),
          ]
        : []),
      ...unpriced(lying.filter((h) => h.value === null).map((h) => h.asset)),
    ],
    limited = ideas.filter((one) => one.most !== null),
    room = roomFor(MOST - last.length, [loose.length, lose.length, guarded.length, unconfirmed.length, limited.length]);
  return say(
    title,
    [
      ...upTo(
        room[0]!,
        loose,
        (l) => l,
        (more): Line => ({ words: `${more} trades`, text: 'loss not confirmed', good: false }),
      ),
      ...upTo(
        room[1]!,
        lose,
        ({ p, makes }) => gain(`${baseOf(plug, p.market)} ${p.side}, to its ${stopNoun(p.side)}`, makes!),
        (more, rest) => gain(`${more} trades, to their stop losses`, allAtStops(rest, true)!),
      ),
      ...upTo(
        room[4]!,
        limited,
        (one) =>
          gain(
            `${ideaOf(ideas, one)}, ${tradesItself(one.run) ? 'until it stops itself' : one.run.holds?.[0] ? `to its ${stopNoun(one.run.holds[0].side)}` : 'which holds nothing'}`,
            neg(one.most!),
          ),
        (more, rest) =>
          gain(
            `${more} ${sortsOf(rest.map(({ run }) => run))}${rest.every(({ run }) => tradesItself(run)) ? ', until they stop themselves' : ''}`,
            neg(tot(rest.map((one) => one.most!))),
          ),
      ),
      ...upTo(
        room[2]!,
        guarded,
        (x) => gain(`${x.asset} you own, to its stop loss`, noBetter(x.change)),
        (more, rest) => gain(`${more} coins, to their stop losses`, loseInAll(rest)),
      ),
      ...upTo(
        room[3]!,
        unconfirmed,
        (l) => l,
        (more) => says(`${more} coins`, 'loss not confirmed'),
      ),
      ...last,
    ],
    bare[0]
      ? [
          `Set a stop loss on ${baseOf(plug, bare[0].market)}`,
          {
            k: 'exit',
            id: known(plug.daily?.asset(bare[0].market).read())?.id ?? baseOf(plug, bare[0].market),
            market: bare[0].market,
            what: 'stop',
          },
        ]
      : rest
        ? [`Cover all of ${baseOf(plug, rest.market)}`, { k: 'sure', draft: rest.draft! }]
        : ['Upcoming', { k: 'next' }],
    [
      positions.is === 'old' ? `${hadWords(positions.at, 'Trades last read')}.` : '',
      held.some((x) => !x.fees) || guarded.some((x) => !x.fees)
        ? 'Estimated from now, before fees where the exit fee isn’t known.'
        : held.length || guarded.length
          ? 'Estimated from now, including the exit fee.'
          : '',
      ...(missing.length ? [`Not counted. ${missing.map((words) => words.replace(/\.?$/, '.')).join(' ')}`] : []),
      'In a fast market a stop loss can fill worse.',
    ]
      .filter(Boolean)
      .join(' '),
  );
}
/** How far each trade is from being closed by force. When it happens nobody knows. */
function liquidation(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (!/\bliquidat\w*\b|\bmargin call\b/.test(t) || !/\b(i|my|me|am)\b|^liquidations?$/.test(t)) return null;
  const no = noTrades(plug);
  if (no) return no;
  const all = (known(plug.positions.read()) ?? []).filter((p) => !a || a.markets.includes(p.market)),
    near = all.filter((p) => p.room && p.liquidation).sort((x, y) => Number(x.room) - Number(y.room)),
    never = all.filter((p) => p.noLiquidation && !near.includes(p)),
    dark = all.filter((p) => !near.includes(p) && !never.includes(p)),
    f = near[0],
    b = (m: string): string => baseOf(plug, m),
    NEXT = ['Upcoming', { k: 'next' }] as const;
  const unsure = notNow(plug, plug.positions);
  if (unsure) return unsure;
  const none = noOpen(plug, a),
    /** Under an answer about the account's own trades. */
    besides = none.none
      ? ''
      : ` This counts your own trades alone. ${[none.lines.length ? THEIR_OWN : '', none.foot].filter(Boolean).join(' ')}`;
  if (!all.length)
    return none.none
      ? say(`${none.title}, so nothing can be liquidated`, [], a ? coin(a) : NEXT, '')
      : say(none.title, none.lines, a ? coin(a) : NEXT, [none.lines.length ? THEIR_OWN : '', none.foot].filter(Boolean).join(' '));
  const rest = [
    ...(never.length ? [says('No price reaches', never.map((p) => b(p.market)).join(', '))] : []),
    ...(dark.length ? [says('Not known now', dark.map((p) => b(p.market)).join(', '))] : []),
  ];
  if (!f)
    return say(
      !dark.length ? `No price liquidates your ${a ? `${a.symbol} trade` : 'trades'}` : 'How far it is isn’t known now',
      dark.length && never.length ? rest : [],
      a ? coin(a) : NEXT,
      `As things stand now. It moves with your money in trading and with your other trades.${besides}`,
    );
  return say(
    `${b(f.market)} is nearest${dark.length ? ' of those that are known' : ''}: its price has to ${f.side === 'long' ? 'fall' : 'rise'} ${pct(f.room, 1, false)}`,
    [
      ...near.slice(0, 5).map((p): Line => ({
        words: `${b(p.market)} ${p.side} ${p.leverage}×, at ${priced(marketsBy(plug).get(p.market) ?? null, p.liquidation)}`,
        text: `${pct(p.room, 1, false)} away`,
        ...(Number(p.room) < 0.15 ? { bad: true } : {}),
      })),
      ...rest,
    ],
    ['See its trade', { k: 'coin', id: known(plug.daily?.asset(f.market).read())?.id ?? b(f.market) }],
    `As things stand now. It moves with your money in trading and with your other trades.${besides}`,
  );
}
/** "When did I buy sol": known where all of it was bought here. */
function bought(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (
    !a ||
    !/\b(when|what price|how much)\b.*\b(i|my)\b.*\b(buy|bought|pay|paid|get in|entry)\b|\bmy entry\b/.test(t) ||
    /\b(fees?|funding)\b/.test(t)
  )
    return null;
  const no = noCoins(plug) ?? noTrades(plug);
  if (no) return no;
  const x = mineOf(plug, a),
    m = marketsBy(plug).get(a.main) ?? null,
    of = x.all.filter((h) => h.bought),
    none = noneOf(x, a),
    lines = [
      ...of.flatMap((h) => [
        says(`${many(h.amount, 5)} ${a.symbol}, ${day(h.bought!.at)}`, `at ${priced(m, h.bought!.price)}`),
        gain('Since then', boughtGain(h)!),
      ]),
      ...x.ps.map((p) =>
        says(
          `Your ${p.side} ${p.leverage}×${p.openedAt ? `, ${day(p.openedAt)}` : ''}`,
          `in at ${priced(marketsBy(plug).get(p.market) ?? m, p.entry)}`,
        ),
      ),
    ];
  return lines.length
    ? say(
        of.length
          ? `You bought ${nameOf(a)} on ${day(of[0]!.bought!.at)}`
          : x.own
            ? `When your ${a.symbol} coins were bought isn’t known here`
            : none,
        lines,
        coin(a),
        notAll(x.unread),
      )
    : say(
        x.own ? `When your ${a.symbol} was bought isn’t known here` : none,
        [],
        coin(a),
        notAll(x.unread) ??
          x.inOwn ??
          (x.own || !x.there.length ? 'It came from outside, so its price then isn’t known.' : 'Open that wallet to see it.'),
      );
}
/** Somebody he sent money to. */
function person(plug: Plug, t: string): Asked | null {
  const everyone = /^who\b.*\b(send|sent|pay|paid)\b/.test(t);
  if (!everyone && !/^(who|when|how (much|often|many)|what|did|show)\b/.test(t)) return null;
  const money = plug.money,
    people = known(money?.people.read()) ?? [],
    meant = everyone ? [] : whoIn(people, t),
    p = meant.length === 1 ? meant[0] : undefined;
  if (!everyone && !p?.name) return null;
  const no = notRead('people', money?.people) ?? (money && notSure('people', money.people));
  if (!money || no) return no ?? null;
  const history = money.activity?.({ what: 'money' }).read(),
    moves = money.moves?.read(),
    partial = history?.is !== 'known' || !!history.value.coming?.length || !!history.value.gaps?.length || moves?.is !== 'known',
    all = (known(moves) ?? []).filter((m) => m.to.where === 'somebody' && (!p || m.to.address.toLowerCase() === p.address.toLowerCase())),
    pending = all.filter((m) => m.state === 'asking' || m.state === 'moving' || m.state === 'needs you'),
    open = pending.find((m) => m.state === 'asking') ?? pending[0],
    sent = all.filter((m) => m.state === 'arrived'),
    showing = p ? [p] : people.filter((x) => x.times > 0).sort((x, y) => (y.lastSent ?? 0) - (x.lastSent ?? 0)),
    incomplete = partial || sent.length !== sum(showing.map((x) => x.times));
  const check = open && outcomeOf(open),
    waiting = check
      ? [says(check.lead, check.figure), ...(pending.length > 1 ? [says('Other payments to check', String(pending.length - 1))] : [])]
      : [],
    next: readonly [string, Page] = open
      ? ['Check the payment', { k: 'move', id: open.id }]
      : incomplete
        ? ACTIVITY
        : p
          ? [`Send ${p.name} money`, { k: 'send', to: p.address, name: p.name }]
          : ['Send money', { k: 'people' }];
  const lines = p
    ? sent.slice(0, 4).map((m) => {
        const { lead, figure } = outcomeOf(m);
        return says(m.arrives === null ? `${day(m.startedAt)}, ${lead}` : day(m.startedAt), figure);
      })
    : upTo(
        MOST - waiting.length,
        showing,
        (one) =>
          says(
            one.name ?? `${one.address.slice(0, 6)}…${one.address.slice(-4)}`,
            incomplete
              ? 'Paid'
              : `${one.times === 1 ? 'once' : `${one.times} times`}${one.lastSent ? `, last on ${day(one.lastSent)}` : ''}`,
          ),
        (more) => says(`${more} people`, ''),
      );
  if (incomplete)
    return say(
      p ? `Payments to ${p.name}` : 'Your payments',
      [...waiting, ...lines],
      next,
      'The payment history is incomplete. Check Activity before sending again.',
    );
  const title = p
    ? p.times
      ? `You sent ${p.name} money ${p.times === 1 ? 'once' : `${p.times} times`}`
      : `No confirmed payments to ${p.name} yet`
    : showing.length
      ? `You sent money to ${showing.length === 1 ? 'one person' : `${showing.length} people`}`
      : 'No confirmed payments yet';
  return say(title, [...waiting, ...lines], next);
}

/** "What happened while I was away": the sum of the card on Home. */
function missed(plug: Plug, t: string): Asked | null {
  if (!asksMissed(t)) return null;
  const away = known(plug.daily?.away.read()),
    from = away?.since ?? null,
    span = from === null ? '1D' : spanFrom(from),
    b = became(plug, span, from),
    { since, without } = countedSince(plug, span, from);
  if (!b && without)
    return read(
      `What changed ${from === null ? 'in 24 hours' : 'since you left'} isn’t known`,
      [without],
      ['See all that happened', { k: 'away' }],
    );
  if (!b) {
    if (isChecked(plug, span, from))
      return say(
        `Checking what changed ${from === null ? 'in 24 hours' : 'since you left'}…`,
        [],
        ['See all that happened', { k: 'away' }],
      );
    // The question is a good one: what is missing is the account (#22496).
    const now = changeOver(plug, span, from)?.read();
    return now?.is === 'unknown'
      ? read('I can’t tell right now', [now.why], ACTIVITY)
      : now?.is === 'loading'
        ? read('Reading your account…', [], ACTIVITY)
        : null;
  }
  const x = partsOf(b, 4),
    when = since ?? (from === null ? 'in 24 hours' : `since you left, ${long(Date.now() - from)} ago`);
  return say(
    Number(b.made) === 0
      ? `You made and lost ${b.still ? 'nothing' : 'less than a cent'} ${when}`
      : `You are ${b.made.startsWith('-') ? 'down' : 'up'} ${cash(b.made.replace('-', ''))} ${when}`,
    [
      ...x.each.map((c) => gain(c.name, c.made)),
      ...(x.more > 0 || Number(x.rest) ? [gain(x.name, x.rest)] : []),
      ...(Number(b.trades) ? [gain('Your trades and other fees', b.trades)] : []),
    ],
    ['See all that happened', { k: 'away' }],
    ...(without ? [without] : []),
  );
}

// ---------------------------------------------------------------- what would happen
const FALLS = '(?:falls?|fell|drops?|dropped|sinks?|crash(?:es|ed)?|goes down|go down|dumps?|dips?|loses?|tanks?)',
  RISES = '(?:rises?|rose|climbs?|goes up|go up|pumps?|gains?|jumps?|moons?)';
/** "What if btc drops 20%": his coin and his trade together. The big line itself shows a move of everything up to 20%. */
function whatWould(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (
    !/\b(if|when|suppose|happens? (to|when))\b/.test(t) ||
    /\b(tell|alert|notify|ring) me\b|^(if|when|once)\b.*\b(buy|sell|close|long|short)\b|^(?!what\b|how\b|if\b|when\b|suppose\b).*\b(buy|sell|close|long|short)\b.*\b(if|when)\b/.test(
      t,
    )
  )
    return null;
  const every = !a && /\b(everything|all|market|markets|crypto|prices?|coins?)\b/.test(t);
  if (!a && !every) return null;
  const m = new RegExp(
    `\\b(?:(${FALLS})|(${RISES})|(doubles?)|(halves?|half)|(?:goes|go|gets|hits|reaches|falls|drops|rises|is|at)(?: down| up| back)? (?:to|at)?)`,
  ).exec(t);
  if (!m) return null;
  const pc = /(\d+(?:\.\d+)?)\s*(?:%|percent)/.exec(t),
    to = a && !pc ? /(?:\bto|\bhits|\breaches|\bat)\s+\$?(\d+(?:\.\d+)?)(k)?\b/.exec(t) : null,
    rawMark = a ? (known(plug.quote(a.main).read())?.mark ?? null) : null,
    mark: Dec | null = rawMark && isDec(rawMark) && cmp(rawMark, '0') > 0 ? rawMark : null,
    target: Dec | null = to && isDec(to[1]!) ? (to[2] ? mul(to[1]!, '1000', 'half-up') : to[1]!) : null;
  // The word and the digit mean the same: nothing is left of it.
  const zero =
      /\b(?:to|at|is|worth|goes|hits?|reach(?:es)?)\s+\$?(?:zero|nothing|0+(?:\.0+)?)(?![\d.]|\s*(?:%|percent))/.test(t) ||
      (!!m[1] && !!pc && isDec(pc[1]!) && cmp(pc[1]!, '100') === 0),
    move: Dec | null = zero
      ? '-1'
      : target && mark
        ? sub(div(target, mark, 'half-up'), '1')
        : m[3]
          ? '1'
          : m[4]
            ? '-0.5'
            : pc && isDec(pc[1]!)
              ? mul(div(pc[1]!, '100', 'half-up'), m[1] ? '-1' : '1', 'half-up')
              : m[1]
                ? '-0.2'
                : m[2]
                  ? '0.2'
                  : null;
  if (move === null || cmp(move, '-1') < 0 || cmp(move, '0') === 0) return null;
  const way = zero
      ? 'goes to zero'
      : `${cmp(move, '0') < 0 ? 'falls' : 'rises'} ${pct(abs(move), cmp(abs(move), '0.1') < 0 ? 1 : 0, false)}`,
    // with another wallet of theirs "your money" would be theirs too, and a trade there does move
    LOOK = readNow(plug).apart
      ? 'Your other wallets aren’t counted here. This is only a look, before fees.'
      : 'Nothing happens to your money. This is only a look, before fees.';
  const ends = (e: string | null): string =>
    e === 'stop' ? ', hits its stop loss' : e === 'target' ? ', hits its take profit' : e === 'liquidation' ? ', would be liquidated' : '';
  /** Who the exchange closes, or that nobody can rule it out, and what is gone if it keeps the rest of their margin as well. */
  const out = (names: string, unsure: boolean, worst?: number | Dec | null): Line[] => [
    ...(names || unsure ? [says('Liquidation', forced(names ? [names] : [], unsure))] : []),
    ...(worst == null ? [] : [gain('At worst', worst)]),
  ];
  const no = noCoins(plug) ?? noTrades(plug);
  if (no) return no;
  const CANT = 'Try again in a moment. Nothing happens to your money by asking.';
  if (every) {
    const counted = countedOf(plug);
    const now = readNow(plug),
      x = counted === 'all' ? projectAll(plug, now, move) : null;
    if (!x || x.trades === null || x.change === null)
      return say(
        counted === 'reading' ? 'Reading your account…' : 'What that does to your trades can’t be counted right now',
        [],
        ['Open everything', { k: 'worth' }],
        CANT,
      );
    const unread = unreadHere(plug).filter((g) => !g.aside),
      parts = splitCents(x.trades, x.coins, x.byIdeas ?? '0'),
      verb = (cmp(parts.change, '0') < 0 ? 'lose' : 'make') + (now.apart ? 's' : ''),
      of = (e: string): string =>
        [...x.ends, ...x.opened]
          .filter((q) => q.ends === e)
          .map((q) => baseOf(plug, q.market))
          .join(', ');
    return say(
      `If everything ${way}, ${now.apart ? 'the open wallet' : 'you'} ${verb} ${usd(abs(parts.change), false)}${unread.length ? ' on what could be read' : ''}`,
      [
        gain('Your coins', parts.coins),
        ...(known(plug.positions.read())?.length || x.opened.length ? [gain('Your trades', parts.trades)] : []),
        ...(sign(parts.byIdeas) ? [gain('Ideas and copies', parts.byIdeas)] : []),
        ...(['stop', 'target'] as const).flatMap((e) => {
          const all = [of(e), ...ownAt(x.own, e), ...(e === 'stop' ? ideasAtStop(x.stopped) : [])].filter(Boolean);
          return all.length ? [says(e === 'stop' ? 'Hit their stop loss' : 'Hit their take profit', all.join(', '))] : [];
        }),
        ...(onTheWay(plug, x) ? [says('Fill on the way', onTheWay(plug, x))] : []),
        ...(notCounted(plug, x) ? [says('Waiting order, not counted', notCounted(plug, x))] : []),
        ...out(of('liquidation'), x.unsure, x.worst),
        ...unpriced((known(plug.holdings.read()) ?? []).filter((h) => h.value === null && cmp(h.amount, '0') > 0).map((h) => h.asset)),
      ],
      ['Open everything', { k: 'worth' }],
      [notAll(unread), LOOK].filter(Boolean).join(' '),
    );
  }
  const x = mineOf(plug, a!),
    { there } = x,
    now = readNow(plug),
    owned = known(plug.owned?.read())?.find((c) => c.asset === a!.symbol),
    at: Dec | null = zero ? '0' : mark ? (target ?? mul(mark, add('1', move), 'half-up')) : null,
    traded = x.ps.length > 0,
    /** With what waits on it: a stop, a sale, or a buy of a coin that isn't theirs yet. */ lying = now.lying.filter(
      (c) => c.asset === a!.symbol,
    ),
    w = ifMoved(plug.whatIf, x.ps, lying, round(move, 12, 'half-up'), [], zero ? '0' : mark ? target : null),
    met = w.own.flatMap((c) => c.met.map((o) => ({ ...o, market: c.market, ends: c.ends }))),
    said = (o: { market: string | null; price: Dec }): string => priced(o.market ? (marketsBy(plug).get(o.market) ?? null) : null, o.price),
    /** The buys that wait, apart: they cost nothing unless they fill. */ buys = met.filter((o) => o.what === 'buy'),
    sold = met.filter((o) => o.what !== 'buy'),
    far = lying.flatMap((c) =>
      (c.waits ?? []).flatMap((o) =>
        o.what === 'buy' && !buys.some((b) => cmp(b.price, o.price) === 0) ? [{ ...o, market: c.market ?? null }] : [],
      ),
    ),
    ownEnds = !sold.length
      ? ''
      : sold.at(-1)!.ends
        ? `, sold at your ${metNoun(sold.at(-1)!.ends!, 'coin')} at ${said(sold.at(-1)!)}`
        : `, after ${sold.map((o) => `your ${o.what === 'stop' ? metNoun('stop', 'coin') : 'sale'} at ${said(o)} sells ${many(o.size, 5)}`).join(' and ')}`,
    end = (m: string): string => {
      const q = w.ends.find((one) => one.market === m),
        met = (q?.met ?? []).map((o) => `your ${metNoun(o.what)} at ${priced(marketsBy(plug).get(m) ?? null, o.price)}`);
      // Where an order fills first, the stop or the target closes only what that one left.
      return met.length
        ? `, after ${met.slice(0, -1).join(', ')}${met.length > 1 ? ' and ' : ''}${met.at(-1)}${q?.ends === 'liquidation' ? ', then liquidation' : ''}`
        : ends(q?.ends ?? null);
    },
    trade = w.trades ?? '0',
    /** What their ideas hold of it lies in accounts of its own, so none of the sums above has it. */ ideas = ideasMoved(
      alsoIn(plug),
      round(move, 12, 'half-up'),
      (id) => known(plug.quotes.read())?.[id]?.mark,
      (id) => a!.markets.includes(id),
    ),
    held = ideas.change !== null && sign(ideas.change) !== 0,
    holders = holdersOf(alsoIn(plug), coinAt(a!)).map(({ run }) => run),
    bought = tot(buys.map((o) => o.makes ?? '0')),
    own = sub(w.coins, bought),
    all = add(w.change ?? add(trade, w.coins), ideas.change ?? '0'),
    k = marketsBy(plug).get(a!.main) ?? null,
    p = zero ? 'at 0' : at ? `at ${priced(k, at)}` : 'not known now';
  const darkStop =
      x.own && cmp(move, '0') < 0 && owned?.stopsRead === 'unknown'
        ? [says('The stop of your coins', 'can’t be read, so it isn’t counted')]
        : [],
    // Trades and stops of before say neither what would be lost nor that a stop still ends it. Which of them, and of when, stands beside it.
    past = (
      [
        ['Your trades', plug.positions],
        // A coin that is read and has neither a trade nor an order is answered by itself.
        ['Your orders', traded || met.length || far.length ? plug.orders : undefined],
        ['Your coins', x.own ? plug.owned : undefined],
      ] as const
    ).flatMap(([what, of]) => {
      const k = of?.read();
      return k?.is === 'old' ? [says(what, hadWords(k.at, 'last read'))] : [];
    });
  if (
    past.length ||
    (x.own && x.value === null) ||
    w.trades === null ||
    ideas.change === null ||
    x.unread.some((g) => g.id === 'trading' || g.id === 'gaps') ||
    ((x.unread.length || x.inOwn) && !x.own && !traded && !buys.length && !held)
  )
    return say(
      `What that does to your ${a!.symbol} can’t be counted right now`,
      [says('Its price would stand', p), ...past, ...(past.length ? [...darkStop, ...out('', w.unsure || traded)] : [])],
      coin(a!),
      [x.unread.length ? leftOut(x.unread) : (x.inOwn ?? ''), CANT].filter(Boolean).join(' '),
    );
  if (!x.own && !traded && !buys.length && !held)
    return say(
      `If ${nameOf(a!)} ${way}, nothing changes ${now.apart ? 'in the open wallet' : 'for you'}`,
      [
        ...(there.length
          ? there.map((one) => says(one.name, `${many(one.amount, 5)} ${a!.symbol}`))
          : [says('You own', `no ${a!.symbol}`)]),
        says('Its price would stand', p),
        ...far.slice(0, 3).map((o) => says(`Your buy at ${said(o)}`, 'isn’t reached')),
      ],
      coin(a!),
      LOOK,
    );
  return say(
    `If ${nameOf(a!)} ${way}, ${now.apart ? 'the open wallet' : 'you'} ${cmp(all, '0') < 0 ? 'lose' : 'make'}${now.apart ? 's' : ''} ${usd(abs(all), false)}${x.unread.length ? ' on what could be read' : ''}`,
    [
      says('Its price would stand', p),
      ...there.map((one) => says(`${one.name}, not counted`, `${many(one.amount, 5)} ${a!.symbol}`)),
      ...(x.own ? [gain(`${yours(x, a!)}${ownEnds}`, own)] : []),
      ...buys.map((o) => gain(`If your buy of ${many(o.size, 5)} ${a!.symbol} at ${said(o)} fills`, o.makes ?? '0')),
      ...darkStop,
      ...(x.ps.length === 1 ? [gain(`Your ${x.ps[0]!.side} ${x.ps[0]!.leverage}×${end(x.ps[0]!.market)}`, trade)] : []),
      ...(x.ps.length > 1
        ? [
            gain(`Your ${x.ps.length} trades`, trade),
            ...x.ps.filter((p) => end(p.market)).map((p) => says(`The ${p.side} ${p.leverage}×`, end(p.market).slice(2))),
          ]
        : []),
      ...(held
        ? [
            gain(
              `Y${yoursOf(holders).slice(1)}${ideas.stopped.map((one) => `, ${holders.length === 1 ? 'ends' : 'one ends'} at its ${stopNoun(one.side)} at ${priced(k, one.at)}`).join('')}`,
              ideas.change!,
            ),
          ]
        : []),
      ...out(
        // A trade in another coin on the same margin goes with it, though its own price never moved.
        w.ends
          .filter((q) => q.ends === 'liquidation' && !x.ps.some((p) => p.market === q.market))
          .map((q) => baseOf(plug, q.market))
          .join(', '),
        w.unsure,
        w.worst == null ? w.worst : add(w.worst, ideas.change),
      ),
    ],
    coin(a!),
    `${x.unread.length ? `${notAll(x.unread)} ` : ''}${LOOK}${/\d|zero|double|hal/.test(t) ? '' : ' You named no number, so this is 20%.'}`,
  );
}

// ---------------------------------------------------------------- one coin, two, or the whole market
const price = (plug: Plug, a: Asset): string =>
  priced(marketsBy(plug).get(a.main) ?? null, known(plug.quote(a.main).read())?.mark ?? known(plug.quotes.read())?.[a.main]?.mark);
/** What stands in place of "Price now" once `price` isn't of now, in the words of the room's top line. On the phone an answer covers that line (#20800). */
function oldPrice(plug: Plug, a: Asset): string | null {
  const own = plug.quote(a.main);
  return known(own.read())?.mark ? ageNow(own) : known(plug.quotes.read())?.[a.main]?.mark ? ageNow(plug.quotes) : null;
}
function changed(plug: Plug, a: Asset): DayMove {
  const row = known(plug.daily?.board?.read())?.rows[a.id],
    all = [dayOf(known(plug.quote(a.main).read())), dayOf(known(plug.quotes.read())?.[a.main]), dayIn(row)];
  return all.find((x) => x.move !== null) ?? { move: null, closed: null };
}
/** At the head of a line: "In 24 hours", "Since New York closed, Wed 16:00". */
const headOf = (closed: Time | null): string => spanWords(closed).replace(/^./, (x) => x.toUpperCase());
function facts(plug: Plug, a: Asset): { lines: Line[]; f: ReturnType<typeof rowOf> } {
  const f = rowOf(plug, a),
    { move, closed } = changed(plug, a);
  return {
    f,
    lines: [
      says(oldPrice(plug, a) ?? 'Price now', price(plug, a)),
      share(headOf(closed), move),
      share('In a week', f?.week),
      share('In a month', f?.month),
    ],
  };
}
const rowOf = (plug: Plug, a: Asset) => known(plug.daily?.board?.read())?.rows[a.id] ?? null;
/** Nobody knows what comes. What is usual is known. */
function comes(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (
    ((!asksAhead(t) || /\b(costs?|charged?|commissions?|pay)\b/.test(t)) &&
      !/\bshould (i|we)\b|\bis (it|now|this) (a )?(good|bad|right|best)?\s*(time|moment|worth|safe|smart|too late|late)\b|\b(will(?! you\b.*\b(?:i|my|we|our)\b)|gonna|going to)\b|\bhow (high|low|far) (can|could|will|might)\b|\b(predict\w*|forecast|prediction|outlook|bottom(ed)?|worth (buying|it|getting)|good (buy|investment|entry)|(best|good|which|what)\b.*\bto (buy|invest in|sell|get)|buy or sell|bull(ish)?|bear(ish)?|where is .* (going|headed|heading)|next (week|month|year)|tomorrow)\b/.test(
        t,
      )) ||
    /\b(liquidat\w*|deposit|withdraw\w*|arrive\w*|funding|stops?|fees?|order|alert|undo|my (money|transfer))\b/.test(t)
  )
    return null;
  const T = 'We give no advice. These are the figures.';
  if (!a)
    return read(
      'Nobody can tell you that',
      ['We give no advice on what to buy or sell. What moved, how far a usual day goes and what you own is all here.'],
      ['Look at the markets', { k: 'markets' }],
    );
  const x = facts(plug, a),
    u = known(plug.daily?.facts?.(a.id).read())?.usual.find((y) => y.days === 1),
    own = mineOf(plug, a),
    { there } = own;
  return say(
    `Nobody knows what ${nameOf(a)} will do`,
    [
      ...x.lines,
      ...(u ? [says('8 of 10 days ended between', `${pct(u.low, 1)} and ${pct(u.high, 1)}`)] : []),
      ...(own.own
        ? [says(own.unread.length ? SOME : 'You own', own.value === null ? `${many(own.amount, 5)} ${a.symbol}` : usd(own.value, false))]
        : x.f?.top
          ? [says('Under its highest price', pct(`-${x.f.top.below.replace('-', '')}`, 0))]
          : []),
      ...there.map((one) => says(one.name, usd(one.cents, false))),
    ],
    coin(a),
    T,
  );
}
/** "Why is btc down": what moved is known, the reason isn't. */
function whyOne(plug: Plug, t: string, a: Asset | undefined): Asked | null {
  if (!a || !/^(why|how come|what happened|what('?s| is) (happening|going on|up|wrong))\b/.test(t)) return null;
  const x = facts(plug, a),
    { move: v, closed } = changed(plug, a),
    g = known(plug.daily?.board?.read())?.groups.find((y) => y.group === a.group),
    times = Number(x.f?.times ?? 0),
    old = oldPrice(plug, a);
  return say(
    v === null
      ? `How ${nameOf(a)} moved in the last 24 hours isn’t known now`
      : `${nameOf(a)} ${old ? 'was' : 'is'} ${Number(v) < 0 ? 'down' : 'up'} ${pct(v, 2, false).replace('−', '')} ${spanWords(closed)}. The reason isn’t known here`,
    [
      ...(times ? [says('Against a usual day', times >= 1.5 ? `${times.toFixed(1)} times as far` : 'like any day')] : []),
      ...(g ? [says(`Of all ${GROUPS[g.group]?.toLowerCase() ?? 'markets'}`, `${g.rose} rose, ${g.fell} fell`)] : []),
      ...(old ? x.lines.slice(0, 1) : []),
      ...x.lines.slice(2),
    ],
    coin(a),
    'We read prices, not news.',
  );
}
function versus(plug: Plug, t: string, all: readonly Asset[]): Asked | null {
  if (
    all.length !== 2 ||
    !/\b(vs|versus|or|and|against|compare\w*|than)\b/.test(t) ||
    /\b(i|my)\b/.test(t) ||
    (!/^(?:which|what|who|how|compare|is|was|did|has)\b/.test(t) &&
      /\b(?:buy|sell|close|long|short|stop|sl|target|tp|flip|cancel|reduce|trim)\b/.test(t))
  )
    return null;
  const [a, b] = all as [Asset, Asset],
    fa = rowOf(plug, a),
    fb = rowOf(plug, b),
    both = (w: string, x: Dec | null | undefined, y: Dec | null | undefined): Line =>
      says(w, `${a.symbol} ${pct(x, 1)}, ${b.symbol} ${pct(y, 1)}`),
    ca = changed(plug, a),
    cb = changed(plug, b),
    // Two figures are only compared over the same time: a share and a coin over 24 hours.
    same = ca.closed === cb.closed,
    day24 = (x: Asset): Dec | null =>
      known(plug.quote(x.main).read())?.change24h ?? known(plug.quotes.read())?.[x.main]?.change24h ?? rowOf(plug, x)?.day ?? null,
    da = same ? ca.move : day24(a),
    db = same ? cb.move : day24(b),
    closed = same ? ca.closed : null,
    // The time that was asked about decides, and without one the last day.
    asked = spanOf(t, Date.now()),
    back = asked && asked !== 'unknown' && asked.back !== 'day' ? asked.back : undefined,
    [va, vb] = back ? [fa?.[back] ?? null, fb?.[back] ?? null] : [da, db],
    span = back ? SPAN[back] : spanWords(closed),
    first = Number(va) >= Number(vb) ? a : b;
  return {
    ...say(
      va === null || vb === null
        ? `Which did better ${span} isn’t known now: ${va === null ? (vb === null ? 'both are' : `${nameOf(a)} is`) : `${nameOf(b)} is`} still missing`
        : `${nameOf(first)} did better than ${nameOf(first === a ? b : a)} ${span}`,
      [
        both(headOf(closed), da, db),
        both('In a week', fa?.week, fb?.week),
        both('In a month', fa?.month, fb?.month),
        both('In 3 months', fa?.quarter, fb?.quarter),
        says('A usual day', `${a.symbol} ±${pct(fa?.usual, 1, false)}, ${b.symbol} ±${pct(fb?.usual, 1, false)}`),
      ],
      coin(first),
      // Both prices are of the same list, and the other one stands under this with its own.
      oldPrice(plug, first) ?? '',
    ),
    also: coin(first === a ? b : a),
  };
}
const SPAN = { week: 'in a week', month: 'in a month', quarter: 'in 3 months' } as const;
/** "Is btc up", "gold price", "how did nvidia do this week". */
function howIs(plug: Plug, t: string, all: readonly Asset[]): Asked | null {
  const a = all[0];
  if (!a || all.length > 1 || /\b(i|my|me)\b/.test(t)) return null;
  const high = /\b(all[- ]time high|ath|highest|record|peak|from its (top|high))\b/.test(t);
  if (
    !high &&
    !/\b(price|prices|cost|worth|up|down|doing|did|do|moved?|moving|trading|at|today|yesterday|week|month|quarter|now|much|rise|rising|rose|fall|falling|fell|perform\w*|chart|gained?|lost)\b/.test(
      t,
    )
  )
    return null;
  const x = facts(plug, a),
    s = spanOf(t, Date.now()),
    back = s && s !== 'unknown' ? s.back : 'day',
    today = changed(plug, a),
    v = back === 'day' || !back ? today.move : x.f?.[back],
    span = back === 'day' || !back ? spanWords(today.closed) : SPAN[back];
  if (high)
    return x.f?.top
      ? say(
          `${nameOf(a)} stands ${pct(x.f.top.below, 0, false).replace('−', '')} under its highest price`,
          [
            says(
              `Highest, ${day(x.f.top.at)} ${new Date(x.f.top.at).getFullYear()}`,
              priced(marketsBy(plug).get(a.main) ?? null, x.f.top.price),
            ),
            ...x.lines,
          ],
          coin(a),
          'As far back as it trades here.',
        )
      : null;
  const other = s === 'unknown' || (s && !s.back),
    dark = v === null || v === undefined,
    way = `${Number(v) < 0 ? 'down' : 'up'} ${pct(v, 2, false).replace('−', '')} ${span}`,
    now = price(plug, a),
    old = oldPrice(plug, a),
    is = old ? 'was' : 'is',
    asksPrice = !s && /\b(price|prices|cost|much|worth|trading)\b/.test(t);
  return say(
    other
      ? `For ${nameOf(a)} I know the last 24 hours, the week and the month`
      : asksPrice && now === '–'
        ? `The price of ${nameOf(a)} isn’t known now`
        : dark
          ? `${asksPrice ? `${nameOf(a)} ${is} at ${now}. ` : ''}How ${asksPrice ? 'it' : nameOf(a)} moved ${span} isn’t known now`
          : `${nameOf(a)} ${is} ${asksPrice ? `at ${now}, ` : ''}${way}`,
    x.lines,
    coin(a),
    other ? 'The chart on its page shows every day.' : '',
  );
}
const GROUPS: Readonly<Record<string, string>> = {
  crypto: 'Coins',
  stock: 'Shares',
  index: 'Indices',
  metal: 'Metals',
  commodity: 'Raw materials',
  currency: 'Currencies',
  all: 'Everything',
};
/** "How is the market today". */
function market(plug: Plug, t: string): Asked | null {
  if (
    !/\b(market|markets|crypto|stocks?|shares|indices|metals|everyone|everything)\b/.test(t) ||
    !/^(how|what|why|is|are|did|show)\b|^(the )?(market|markets|crypto)( today| now)?$/.test(t) ||
    !/\b(doing|up|down|today|happening|going|market|markets|now|look\w*|red|green)\b/.test(t) ||
    /\b(i|my|me|which|best|worst|most|order|orders|open|close)\b/.test(t)
  )
    return null;
  const all = known(plug.daily?.board?.read())?.groups.filter((g) => g.group !== 'all' && g.count > 2) ?? [],
    only = /\bcrypto\b/.test(t)
      ? 'crypto'
      : /\b(stocks?|shares)\b/.test(t)
        ? 'stock'
        : /\bindices\b/.test(t)
          ? 'index'
          : /\bmetals\b/.test(t)
            ? 'metal'
            : 'crypto',
    g = all.find((x) => x.group === only);
  if (!g) return null;
  const old = ageNow(plug.quotes);
  return {
    ...say(
      `${g.rose} of ${g.rose + g.fell} ${GROUPS[only]!.toLowerCase()} rose in 24 hours`,
      all.map((x) => share(`${GROUPS[x.group]}, the middle one`, x.middle)),
      ['Open Markets', { k: 'markets' }],
      `${t.startsWith('why') ? 'We read prices, not news, so the reason isn’t known here. ' : ''}Half did better than the middle one, half worse.${old === null ? '' : ` ${old}.`}`,
    ),
    common: true,
  };
}
/** The size it is told for where none was typed. */
const USUAL: Dec = '1000';
/** What a trade costs, in general or at the size that was typed. What he paid so far is another question. */
function costs(plug: Plug, t: string): Asked | null {
  if (
    !/\b(fees?|commissions?|costs?|charge)\b/.test(t) ||
    /\b(did|paid|month|monthly|week|year|yesterday|so far|have i|today|my|last|past|\d+ ?(d|h|days?|hours?))\b/.test(t)
  )
    return null;
  const btc = known(plug.daily?.asset('BTC').read()),
    aheadOf = (amount: Dec) =>
      btc
        ? plug.preview({
            do: 'open',
            market: btc.main,
            side: 'long',
            size: { in: 'quote', amount },
            kind: 'market',
            stop: 'none',
            target: 'none',
          })
        : null,
    typed = tradeCostSize(t) ?? USUAL,
    first = aheadOf(typed),
    // a size the preview has no fee for gets the usual list, which names its own size
    other = typed !== USUAL && !!first && !first.fee && !first.problems.some((x) => x.reading),
    amount = other ? USUAL : typed,
    ahead = other ? aheadOf(USUAL) : first,
    sum = `$${grouped(amount, { places: places(amount) ? 2 : 0 })}`,
    buy = plug.daily?.swap({ from: 'USDC', to: 'BTC', give: amount })?.fee,
    trade = ahead?.fee ?? null,
    asksTrade = asksTradeCost(t),
    ways = plug.money?.ways?.read(),
    out = ways?.is === 'known' ? ways.value.find((w) => w.from === 'trading' && w.to === 'wallet') : undefined,
    month = known(plug.change('1M', 'everything').read()),
    paid = month?.misses ? undefined : month?.fees;
  // what was asked for is on its way: said so, and never answered without it or as something nobody knows
  if (!trade && (asksTrade || !buy) && (plug.daily?.asset('BTC').read().is === 'loading' || ahead?.problems.some((x) => x.reading)))
    return read('Reading what things cost…', [], ACTIVITY);
  // the fee of a withdrawal alone would stand in front of the page that names them all
  if (!buy && !trade) return null;
  const each = [
    ...(buy ? [says(`Buying a coin for ${sum}`, estimatedCost(buy))] : []),
    ...(trade ? [says(`A trade of ${sum}, each way`, estimatedCost(trade))] : []),
  ];
  return say(
    'What things cost here',
    [
      ...(asksTrade ? each.reverse() : each),
      ...(out ? [says('Withdrawing to your wallet', feeAhead({ way: out, fee: out.fee }))] : []),
      ...(paid ? [made('You paid in 30 days', paid)] : []),
    ],
    ACTIVITY,
    'Every review shows the fee before you hold.',
  );
}

/** The year that was named, or the newest. Its page has the others, and the files. */
function taxes(plug: Plug, t: string): Asked | null {
  const live = plug.money?.years;
  if (!live || !asksTaxes(t)) return null;
  const page = ['Open tax reports', { k: 'taxes' }] as const,
    got = live.read(),
    all = known(got);
  if (!all?.length) return read('Tax reports', [whyNow({ what: 'Your tax reports', of: [live], none: NO_YEAR })], page);
  const now = new Date().getFullYear(),
    id = /\b20\d\d\b/.exec(t)?.[0] ?? (/\blast year\b/.test(t) ? String(now - 1) : null),
    y = id ? all.find((x) => x.id === id) : all[0];
  if (!y) return read(`No tax report for ${id}`, ['No report is available for that year.'], page);
  return say(
    `${y.id} tax report`,
    yearLines(y).map(([name, v]) => made(name, v)),
    page,
    /\b(owe|due|pay|paid|how much tax(?:es)?)\b/.test(t) ? NO_TAX_SUM : yearLacks(y),
  );
}

/** One question, one answer, or none. */
export function toldOf(plug: Plug, text: string): Asked | null {
  const t = numbersIn(text)
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[?!.\s]+$/, '')
    .replace(/^(how|what|who|where|when|why)(?:'s|s)\b/, '$1 is');
  if (t.length < 3) return null;
  if (/^(help|\?|(what|how) can i (ask|say|do)( here)?|what can you do|how (does|do) (this|it|i use this)( work)?)$/.test(t))
    return read(
      'What you can say here',
      [
        'To do something: “buy 200 of eth”, “close half of btc”, “stop btc at 45,000”, “send 50 to mara”, “undo”. You see a review before anything is sent.',
        'To ask something: “why am i down”, “how much can i lose”, “worst day”, “what if btc drops 10%”, “is gold up”.',
      ],
      null,
    );
  const tax = taxes(plug, t);
  if (tax) return tax;
  // "Export my trades" wants the file, and isn't answered with how many stand open.
  if (
    /^(?:please )?(?:export|download|save) (?:all )?(?:of )?(?:my |the )?(?:trades?|trading|trade history|history|activity|orders?)\b/.test(
      t,
    )
  )
    return null;
  if (/^(where|how)\b.*\b(see|find|look|view)\b.*\b(history|past|trades|activity|fees|payments?)\b/.test(t))
    return read('Your history', ['Activity holds every trade, fee and payment, day by day.'], ACTIVITY);
  const deal = dealIn(plug, text);
  if (deal) return deal;
  const next = whatNext(plug, t);
  if (next) return next;
  const how = howTo(plug, t);
  if (how) return how;
  if (!/^(open|which|what|worst|best) /.test(t) && formsOf(plug, t).length) return null;
  if (/\bmore than (i have|i own|my (money|account|balance))\b/.test(t))
    return read('Liquidation', [wordIn('liquidation')!.note], ['See what is at risk', { k: 'next' }]);
  const all = namedIn(plug, text),
    a = all[0];
  return (
    lastIn(plug, text) ??
    person(plug, t) ??
    whatWould(plug, t, a) ??
    liquidation(plug, t, a) ??
    whatOpen(plug, t) ??
    walkAway(plug, t) ??
    whatNeeds(plug, t) ??
    couldLose(plug, t, a) ??
    funding(plug, t) ??
    bought(plug, t, a) ??
    comes(plug, t, a) ??
    versus(plug, t, all) ??
    onOne(plug, t, a) ??
    spending(plug, t) ??
    iHave(plug, t, a) ??
    whyOne(plug, t, a) ??
    howIs(plug, t, all) ??
    (a ? null : (missed(plug, t) ?? lists(plug, t) ?? everMade(plug, t) ?? days(plug, t) ?? market(plug, t))) ??
    costs(plug, t) ??
    wordIs(t)
  );
}
/** Nothing here answers it. The nearest thing does something, and the question stays unanswered in so many words. */
export function notKnown(plug: Plug, text: string): Asked {
  const a = namedIn(plug, text)[0],
    t = text.toLowerCase(),
    near: readonly [string, Page] = a
      ? coin(a)
      : /\b(money|dollars?|withdraw\w*|send|sent|deposit|bank|card|pay)\b/.test(t)
        ? ['Open Money', { k: 'money' }]
        : /\b(coins?|stocks?|price|prices|market|markets|chart)\b/.test(t)
          ? ['Open Markets', { k: 'markets' }]
          : ACTIVITY;
  return read(
    'I can’t answer that yet',
    [
      `You can ask what you have, what made or lost it, what a coin did, what you paid, or what would happen if a price falls. ${a ? `The nearest thing is ${nameOf(a)} itself.` : 'The nearest thing is one press away.'}`,
    ],
    near,
  );
}
