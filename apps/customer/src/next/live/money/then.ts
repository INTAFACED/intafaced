/** What everything was worth and what changed it, for the screens: `worth`, `change`, `changeUntil` and `changeSince`. */
import { coinName } from '@intafaced/contracts/coin-name';
import { missedIn, missedWords } from '../../base/made';
import type { Counted, MarketId, Change, Dec, Holding, Known, Live, Missed, Point, Range, Time } from '../../plug';
import { add, dec, ratio, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueAccountHistory, VenuePosition } from '../../../features/trade/venue-api';
import * as account from '../account';
import { pastPrices, quotes } from '../market';
import { everyDay, everySlice } from '../markets/pasts';
import { lastVisit, type Seen } from '../markets/visit';
import { answered, userId } from '../services';
import {
  countsPersonal,
  derive,
  has,
  kept,
  live,
  LOADING,
  map,
  perKey,
  perLens,
  perObject,
  reached as timeIs,
  readNow,
  type Answer,
  type Get,
  type Store,
} from '../store';
import { createBehind } from './behind';
import { between, stands, type BetweenIn, type BetweenKept, type Open, type Still } from './between';
import { closeAt, isSettled, latest, near, ofCandles, ofDays, ofLine, ofPast, type Closes } from './closes';
import { cameBefore, countsAs, sinceNobodyKnows, unexplained, unlistedIn, unseenIn, type Unseen } from './coins';
import { copyReadAt } from './copied';
import { neverThere, type There } from './never-there';
import type { Have } from './have';
import { coinsBehind, have, holdings as own } from './index';
import { listed, type Listed } from './lists';
import { pinnedIn, WITHOUT_SPENDING, type Pins } from './months-shared';
import { pins } from './months-kept';
import { atTheirTime } from './months-unseen';
import type { Leg, Moved } from './moved';
import {
  cameIn,
  byPrice,
  driftOf,
  feesBefore,
  HOLE,
  holed,
  isDollar,
  joinedUntil,
  listedSince,
  madeOf,
  partsOf,
  pastOf,
  readable,
  saidIn,
  touches,
  unread,
  within,
  type Made,
  type Moment,
  type Past,
  type PastIn,
  type Said,
  type WayKept,
} from './past';
import { spending, wallet } from './reads';
import { inSavings } from './savings';
import { isHere, whichOne } from './settled';
import { changeIn, type Span } from './spans';
import { unlisted } from './unlisted';

/** `recorded`: everything but Spending, which the bank keeps and `months-spending.ts` lays over it. For what has to be exact on paper. */
export type Of = Counted | 'recorded';
/** What only the exchange tells: nothing of it lies in a wallet or in Spending. */
const atExchange = (of: Of) => of === 'trading' || of === 'place';

const ONE = dec('1')!;
const LONG: Record<Range, number> = {
  '1D': 86_400_000,
  '1W': 7 * 86_400_000,
  '1M': 30 * 86_400_000,
  '3M': 91 * 86_400_000,
  '1Y': 365 * 86_400_000,
  ALL: Infinity,
};
/** Where the sum of a range may begin: at the last moment that the exchange recorded before it. */
export const beganBy = (range: Range): Time => Date.now() - LONG[range] - HOLE[range];
/** How many of the ranges are whole for whoever knows everything since then. */
export const wholeSince = (from: Time): number => (Object.keys(LONG) as Range[]).filter((range) => from <= beganBy(range)).length;
const RECORDS = {
  '1D': ['day'],
  '1W': ['week', 'day'],
  '1M': ['month', 'week', 'day'],
  '3M': ['all', 'month'],
  '1Y': ['all', 'month'],
  ALL: ['all', 'month'],
} as const;
/** A moment for each candle of the range. What is read of them reaches back further than the range does. */
const STEPS: Record<Range, readonly [string, number]> = {
  '1D': ['15m', 900_000],
  '1W': ['30m', 1_800_000],
  '1M': ['2h', 7_200_000],
  '3M': ['1d', 86_400_000],
  '1Y': ['1d', 86_400_000],
  ALL: ['1d', 86_400_000],
};
export const answer = <T>(one: Known<T>): Answer<T> =>
  one.is === 'known' || one.is === 'old'
    ? { value: one.value, at: one.at, ...(one.is === 'old' ? { late: true } : {}) }
    : one.is === 'loading'
      ? LOADING
      : // it stays as long as it can by itself, so nothing that stands on it does so longer
        { missing: 'unread', why: one.why, over: true };

const made = new WeakMap<object, Closes>();
/** The same answer is worked out once. */
function once<T extends object>(from: T, work: (from: T) => Closes): Closes {
  const known = made.get(from) ?? work(from);
  made.set(from, known);
  return known;
}
/** What our service keeps of a market for everybody: the last day, and three months. It costs the exchange nothing. */
function sharedCloses(get: Get, market: MarketId): Closes[] {
  const [lines, days] = [get(everySlice), get(everyDay)];
  const [line, past] = [has(lines) ? lines.value?.[market] : undefined, has(days) ? days.value?.[market] : undefined];
  return [...(line ? [once(line, ofLine)] : []), ...(past ? [once(past, ofDays)] : [])];
}
const ownCloses = (get: Get, market: MarketId, [step, ms]: readonly [string, number]): Answer<Closes> => {
  const now = answered(get(pastPrices(`${market} ${step}`)));
  return has(now)
    ? { ...now, value: once(now.value, (one) => ('from' in one ? ofPast(one, ms, now.at) : ofCandles(one, ms, now.at))) }
    : now;
};
type Price = (asset: string, at: Time) => Scaled | null;
type ClosesBy = ReadonlyMap<string, readonly Closes[]>;
const priceOf =
  (by: ClosesBy): Price =>
  (asset, at) => {
    const all = by.get(asset) ?? [];
    return closeAt(all, at) ?? near(all, at)?.price ?? latest(all, at);
  };
/** The candles of each coin that has a market. While some are still being read it says `loading`. `over`: nobody waits for them any more. */
function closesBy(get: Get, coins: Iterable<string>, step: readonly [string, number], shared = false, over = false): ClosesBy | 'loading' {
  const asks = [...coins];
  const priced = get(quotes);
  // which coins have a market comes with the quotes: before them no price is known, and none is missing yet
  if (asks.length > 0 && priced.is === 'loading') return 'loading';
  const known = 'value' in priced ? priced.value : {};
  const by = new Map<string, readonly Closes[]>();
  // Whoever waits at the first coin asks for the next one only after its answer: thirteen coins were thirteen answers in a row. So all are asked first.
  let waits = false;
  for (const asset of asks) {
    const market = marketsOf(asset).find((id) => known[id]);
    if (!market) continue;
    const now = ownCloses(get, market, step);
    if (!has(now) && now.missing === 'loading') waits = true;
    by.set(asset, [...(has(now) ? [now.value] : []), ...(shared ? sharedCloses(get, market) : [])]);
  }
  return waits && !over ? 'loading' : by;
}
/** The price of a coin at any moment that `step` reaches back to. A coin whose candles are still being read says `loading`. */
export function pricesAt(
  get: Get,
  coins: Iterable<string>,
  step: readonly [string, number],
  shared = false,
  made: (by: ClosesBy) => Price = priceOf,
  over = false,
): Price | 'loading' {
  const by = closesBy(get, coins, step, shared, over);
  return by === 'loading' ? by : made(by);
}
/** The price of a coin that has a market didn't come, so a moment that another look knows can be missing. */
const anySilent = (get: Get, coins: Iterable<string>, step: readonly [string, number]): boolean => {
  const priced = get(quotes);
  const known = 'value' in priced ? priced.value : null;
  return [...coins].some((asset) => {
    const market = known && marketsOf(asset).find((id) => known[id]);
    return known === null || (market != null && !has(ownCloses(get, market, step)));
  });
};
const marketsOf = (asset: string): MarketId[] => [`${asset}-USDC`, `${asset}-PERP`];

/** The same function for as long as its candles are the same ones: months of rows are made with it, and new quotes come every second. */
function steadyPrice(): (by: ClosesBy) => Price {
  const lasts = perLens((): { one: { readonly by: ClosesBy; readonly price: Price } | null } => ({ one: null }));
  return (by) => {
    const last = lasts();
    const isSame = (was: ClosesBy) =>
      was.size === by.size &&
      [...by].every(([asset, all]) => all.length === was.get(asset)?.length && all.every((one, k) => one === was.get(asset)?.[k]));
    if (!last.one || !isSame(last.one.by)) last.one = { by, price: priceOf(by) };
    return last.one.price;
  };
}
const samePrice = steadyPrice();
/** The coins whose worth on the day they moved is asked. One that was bought or sold for dollars says it itself, and each other one is a read of the exchange. */
const unpriced = (moved: readonly Moved[]): readonly string[] => [
  ...new Set(
    moved
      .flatMap((one) => [...one.legs, ...(one.fee ? [one.fee] : [])].filter((leg) => !isDollar(leg.asset) && leg.asset !== one.each?.asset))
      .map((leg) => leg.asset),
  ),
];
const everUnpriced = kept(({ moved }: { moved: readonly Moved[] }) => unpriced(moved));
/** What a coin was worth on the day it moved: the one answer for every list of moves. */
export const paidAt = (get: Get, moved: readonly Moved[], over = false) =>
  pricesAt(get, everUnpriced({ moved }), STEPS.ALL, false, samePrice, over);
/**
 * So long a month on paper and the lists of moves wait for past prices. The exchange can hold one back for minutes, and "Still reading your months…"
 * (#23303) and "Still reading what moved…" (#23337) stood there all that time for everybody who had ever traded. After that it is a price that didn't
 * come: the page says so or does without it, no month is kept of it, and it is counted anew as soon as the price is there.
 */
const PRICES_WAIT_MS = 6_000;
/** Whether the wait is over. `waits`: a price is still on its way. Each wallet and each account waits for itself. */
function priceClock(): (get: Get, waits: boolean) => boolean {
  const keeps = perLens((): { slow: { readonly whose: string; readonly since: Time } | null } => ({ slow: null }));
  return (get, waits) => {
    const mine = keeps();
    const whose = whichOne(get);
    if (!waits) mine.slow = null;
    else if (mine.slow?.whose !== whose) mine.slow = { whose, since: Date.now() };
    return mine.slow !== null && get(timeIs(mine.slow.since + PRICES_WAIT_MS));
  };
}
const listsOver = priceClock();
/** `paidAt` for the lists of moves, which show what they know once the wait is over. A move whose price is missing then has no worth, never zero. */
export function paidInTime(get: Get, moved: readonly Moved[]): Price | 'loading' {
  const price = paidAt(get, moved);
  return listsOver(get, price === 'loading') ? paidAt(get, moved, true) : price;
}

/**
 * What came in or went out in a coin whose price at that moment isn't final yet: `paidAt` has it from a candle that is still forming, so the same
 * arrival is worth some cents more or less at every read (#22804).
 */
function estimatedIn(
  get: Get,
  all: readonly Moved[],
  moved: readonly Moved[],
  only: PastIn['only'],
  over: boolean,
): NonNullable<Past['estimated']> {
  const by = closesBy(get, everUnpriced({ moved: all }), STEPS.ALL, false, over);
  if (by === 'loading') return [];
  return moved.flatMap((one) => {
    if ((one.kind !== 'in' && one.kind !== 'out') || one.toOwnKey || one.crosses !== undefined) return [];
    const open = one.legs.some(
      ({ asset, where, gas }) =>
        !gas &&
        !isDollar(asset) &&
        asset !== one.each?.asset &&
        (!only || only.includes(where)) &&
        by.has(asset) &&
        !isSettled(by.get(asset)!, one.at),
    );
    return open ? [{ at: one.at, way: one.kind }] : [];
  });
}

/** When each market was traded first and last. */
const tradedIn = perObject((moved: readonly Moved[]) => {
  const all = new Map<MarketId, { first: Time; last: Time }>();
  for (const { at, traded } of moved) {
    if (!traded) continue;
    const { first, last } = all.get(traded.market) ?? { first: at, last: at };
    all.set(traded.market, { first: Math.min(at, first), last: Math.max(at, last) });
  }
  return all;
});
/** Every coin that a move took or brought, a dollar too. */
const assetsIn = perObject((moved: readonly Moved[]) => [
  ...new Set(moved.flatMap((one) => [...one.legs, ...(one.fee ? [one.fee] : [])]).map((leg) => leg.asset)),
]);

/** When anything of theirs moved first. */
const firstMove = perObject((moved: readonly Moved[]): Time => moved.reduce((least, { at }) => Math.min(least, at), Infinity));
const atTrading = perObject((moved: readonly Moved[]) => moved.filter((one) => touches(one, ['trading'])));

/** For more markets than this the candles that everybody shares have to do: each of them is a read of the exchange. */
const MOST_OWN = 8;
/** Our service keeps the days of every market this far back. */
const SHARED_DAYS = 90 * 86_400_000;
type ClosesLookup = (market: MarketId) => readonly Closes[];
/** The same lookup function for as long as every market's candles are the same ones. */
function steadyCloses(): (by: ClosesBy) => ClosesLookup {
  const lasts = perLens((): { one: { readonly by: ClosesBy; readonly closes: ClosesLookup } | null } => ({ one: null }));
  return (by) => {
    const last = lasts();
    const isSame = (was: ClosesBy) =>
      was.size === by.size &&
      [...by].every(([market, all]) => all.length === was.get(market)?.length && all.every((one, k) => one === was.get(market)?.[k]));
    if (!last.one || !isSame(last.one.by)) last.one = { by, closes: (market) => by.get(market) ?? [] };
    return last.one.closes;
  };
}
const defaultCloses =
  (by: ClosesBy): ClosesLookup =>
  (market) =>
    by.get(market) ?? [];
/**
 * The prices of every market that this person held in the range. `waiting`: some are still being read. `partial`: some didn't come. `dense`: nothing has to be counted between the
 * exchange's own records, so what our service keeps for everybody will do.
 */
function pricesOf(
  get: Get,
  range: Range,
  open: readonly Open[],
  moved: readonly Moved[],
  now: Time,
  dense: boolean,
  made: (by: ClosesBy) => ClosesLookup = defaultCloses,
) {
  const from = now - LONG[range] - HOLE[range];
  const traded = tradedIn(moved);
  const markets = new Set(open.map((one) => one.market));
  for (const [market, { last }] of traded) if (last > from) markets.add(market);
  const step = STEPS[range];
  const alone = dense
    ? []
    : [...markets].filter((one) => step[1] < STEPS.ALL[1] || (traded.get(one)?.first ?? now) < now - SHARED_DAYS).slice(0, MOST_OWN);
  const comes = (one: Answer<unknown>) => !has(one) && one.missing === 'loading';
  const [slices, days] = [get(everySlice), get(everyDay)];
  let waiting = comes(slices) || comes(days);
  let partial = !has(slices) || !has(days);
  const by = new Map(
    [...markets].map((market) => {
      const own = alone.includes(market) ? ownCloses(get, market, step) : null;
      if (own && comes(own)) waiting = true;
      if (own && !has(own)) partial = true;
      return [market, [...(own && has(own) ? [own.value] : []), ...sharedCloses(get, market)]] as const;
    }),
  );
  return { waiting, partial, closes: made(by) };
}
/** When they last looked, and at what prices: what they made since then is counted from that very moment. */
function seenBy(get: Get): BetweenIn['seen'] {
  const one = get(lastVisit);
  if (one.is !== 'known' || !one.value || one.value.user !== get(userId)) return null;
  return seenAt(one.value.seen);
}
const seenAt = perObject(({ at, prices }: Seen): NonNullable<BetweenIn['seen']> => ({ at, price: (market) => dec(prices[market]) }));

/** Whether any coin lies on that network now. What can't be read isn't in the total either. */
export const holdsOn = (get: Get, chainId: number): boolean => {
  const net = wallet(get).find((one) => one.chainId === chainId);
  return !!net && has(net.coins) && net.coins.value.some((one) => one.sure && (dec(one.amount) ?? ZERO) !== ZERO);
};

/** Networks whose moves couldn't be read and on which nothing lies. A network whose coins couldn't be read, one of them included, may hold something. */
const emptyOf = (get: Get, lists: Listed) =>
  lists.gaps.filter(({ chainId }) => {
    const net = wallet(get).find((one) => one.chainId === chainId);
    return !!net && has(net.coins) && net.unread.length === 0 && !holdsOn(get, net.chainId);
  });

/** What isn't in the total, because it couldn't be read. What may leave a place is another question than what lies there. */
const hiddenIn = ({ gaps, stands }: Pick<Have, 'gaps' | 'stands'>) =>
  gaps.filter((one) => one.where !== null && one.amount === null && !one.id.startsWith('leaves-') && !stands?.without.includes(one.id));
/** Networks of the wallet that aren't in the total, each with its coins that can't be read. `null`: all of it. */
const darkOf = (get: Get, out: ReadonlySet<string>): string =>
  JSON.stringify(
    wallet(get).flatMap(({ name, unread }): [string, readonly string[] | null][] =>
      out.has(`wallet-${name}`)
        ? [[name, null]]
        : unread.length > 0 && [...out].some((id) => id.startsWith(`wallet-${name}-`))
          ? [[name, unread]]
          : [],
    ),
  );
const positive = (one: Scaled) => (one < ZERO ? -one : one);
const PROTECTED_AS_NOW = 'Not all protected money transfers are listed. The rest is shown at its current balance.';
const IDEAS_AS_NOW = 'Not all results of your ideas and copies are listed. The rest is shown at its current balance.';
const SAVINGS_AS_NOW = 'Savings earnings are shown at today’s total, not on the day they were earned.';
const ORDERS_AS_NOW = 'Your wallet for orders is shown at its current balance, except for listed transfers. The rest has an unknown date.';
const ORDERS_ALWAYS = 'Some funds in your wallet for orders have an unknown date, so they count from the start.';
const SPENDING_AS_NOW = 'Spending is shown at its current balance. Earlier balances aren’t recorded.';
/** What is no part of the total, though it is theirs or owed by them, for whoever ever moved something there. */
const NOT_COUNTED: Readonly<Record<string, readonly NonNullable<Moved['beside']>[]>> = {
  'Money in a sub-account or a vault isn’t counted here.': ['sub_account', 'vault'],
  'Coins in staking aren’t counted here.': ['staking'],
  'What is lent out at the exchange isn’t counted here.': ['lending'],
  'What is borrowed there isn’t taken off here.': ['loan'],
};
const PASSES: ReadonlySet<Moved['kind']> = new Set(['in', 'out', 'own', 'swap']);
/** When money last went from one place to another. Null: it never did. What we put somewhere came through no network that could be silent. */
const lastPassed = perObject((moved: readonly Moved[]): Time | null =>
  moved.reduce<Time | null>((last, one) => (PASSES.has(one.kind) && !one.grant && (last === null || one.at > last) ? one.at : last), null),
);
/** When anything first came into the wallet or left it, but for what is known to have moved on another network than this one. */
const firstInWallet = perObject((moved: readonly Moved[]) =>
  perKey((network): Time => {
    const here = moved.filter((one) => (one.on ?? network) === network && one.legs.some((leg) => leg.where === 'wallet'));
    return here.reduce((least, { at }) => Math.min(least, at), Infinity);
  }),
);
const LACKS = 'Your wallet has a transfer that isn’t in its history, so your balance before then is unknown.';
/** What was told before a payment was missing doesn't go on standing beside that. */
export const overBy = (why: string): { readonly over?: true } => (why === LACKS ? { over: true } : {});
/** Where the wallet can't be followed back, and what to say about it. `range`: whose first moment may lie a hole later than it should. */
function reaches(get: Get, lists: Listed, now: Time, range: Range = 'ALL'): PastIn['known'] {
  const seen = answer(get(have));
  if (!has(seen)) return [];
  const known: { from: Time; words: string }[] = [];
  const lies = (where: Leg['where']) =>
    seen.value.holdings.filter((one) => one.where === where && !one.onItsWay && positive(dec(one.value) ?? ZERO) > dec('1')!);
  for (const one of lists.passages) {
    const words = `Earlier wallet transfers on ${one.network} aren’t listed.`;
    if (one.from !== null) {
      // An empty wallet needs no older list, unless the exchange paid into it before then: where that went stands only in the part that is missing.
      if (one.from > 0 && (lies('wallet').length > 0 || firstInWallet(lists.moved)(one.network) < one.from))
        known.push({ from: one.from, words });
      // only some coins are looked for there: the past of another one isn't known
      const other = one.coins && lies('wallet').find((coin) => !isDollar(coin.asset) && !one.coins!.includes(coin.asset));
      if (other) known.push({ from: now, words: `${other.asset} transfers in your wallet aren’t listed.` });
    } else if (holdsOn(get, one.chainId)) known.push({ from: now, words });
  }
  const lacks = get(behind);
  // what moved in that hole would be missing in the sum, which then begins after it, and nobody would be told
  if (typeof lacks === 'number') known.push({ from: lacks + (range === 'ALL' ? 0 : HOLE[range]), words: LACKS });
  // The last time money went between the wallet and any other place, the silent network may have been the one: a deposit out of it would
  // read as money from outside. Since then nothing did, so since then the rest is known.
  const passed = lastPassed(lists.moved);
  if (passed !== null) for (const one of emptyOf(get, lists)) known.push({ from: passed, words: `${one.words}.` });
  return known;
}
/** The partner says what lies in Spending now and not what lay there before. */
const spent = (get: Get, holdings: readonly Holding[]): boolean =>
  countsPersonal() &&
  spending(get) !== null &&
  holdings.some((one) => one.where === 'spending' && !one.onItsWay && positive(dec(one.value) ?? ZERO) > dec('1')!);

/** The moves don't come to what lies there: somebody else sent something, it was there before it was theirs, or a list is behind. */
const isUnlisted = (place: 'protected' | 'ideas' | 'savings', holdings: readonly Holding[], moved: readonly Moved[]): boolean =>
  [...unexplained(place, holdings, moved).values()].some((one) => one !== ZERO);

/** More lies in the wallet for orders than its lists tell of. Up to a dollar is what the network took there for a transaction, which none tells. */
const isOlderInOrders = (holdings: readonly Holding[], moved: readonly Moved[]): boolean => {
  const left = unexplained('orders', holdings, moved);
  return holdings.some((one) => {
    const [amount, value, more] = [dec(one.amount) ?? ZERO, dec(one.value) ?? ZERO, left.get(one.asset) ?? ZERO];
    return one.where === 'orders' && amount > ZERO && positive((value * more) / amount) > ONE;
  });
};

export const usesSpending = perObject((moved: readonly Moved[]) => moved.some((one) => one.legs.some((leg) => leg.where === 'spending')));

/** All that a past is counted from but the prices of each coin, and what of them isn't at hand. */
interface Ground {
  readonly time: Time;
  readonly lists: Listed;
  readonly holdings: readonly Holding[];
  readonly records: readonly Made[];
  /** The records lie closer together than the moments that would be counted between them. */
  readonly dense: boolean;
  readonly trades: readonly Open[];
  /** The prices of `trades` and the dollars of now were read at the same moment. */
  readonly together: boolean;
  /** What trading had made in all at the end of the record that `drift` counts from. */
  readonly end: Scaled;
  readonly silent: boolean;
  /** A place that couldn't be read just now is left out. */
  readonly partial: boolean;
  /** What it counts: while a copy stands, everything is what lies in the trading account. */
  readonly of: Of;
  /** What savings made since the beginning, read with what lies there. Only on paper. */
  readonly grown?: Dec;
  /** Coins that no list saw come. Only on paper. */
  readonly unseen: readonly Unseen[];
  readonly unlisted: readonly Unseen[];
  readonly in: Pick<PastIn, 'now' | 'has' | 'unpriced' | 'worth' | 'drift' | 'said' | 'moved' | 'only' | 'notes'>;
  /** What lies there now, while the rest is what was known before something moved. */
  readonly lies?: Scaled;
}
/** Nearer together than this, a price moves by cents between two reads. */
const AT_ONCE = 1_000;
/** Whether these moments lie closer together than the ones that would be counted between them. */
const isClose = (at: readonly Time[], range: Range): boolean =>
  at.length > 1 && at.every((one, i) => i === 0 || one - at[i - 1]! <= 1.5 * STEPS[range][1]);
const pnlOf = ({ pnl }: VenueAccountHistory) => (pnl.known ? pnl.value : []);
/** What was made between the end of one record and the end of `whole`, as the account's own worth tells it. */
function aheadOf(one: VenueAccountHistory, whole: VenueAccountHistory, moved: readonly Moved[]): Scaled {
  if (!one.accountValue.known || !whole.accountValue.known) return ZERO;
  const [a, b] = [one.accountValue.value.at(-1), whole.accountValue.value.at(-1)];
  const [was, is] = [dec(a?.value), dec(b?.value)];
  if (!a || !b || was === null || is === null) return ZERO;
  const since = listedSince(moved);
  return sub(sub(is, was), sub(since(String(Date.parse(a.at))), since(String(Date.parse(b.at)))));
}
interface Records {
  readonly whole: VenueAccountHistory;
  readonly moved: readonly Moved[];
  readonly one: boolean;
}
const inWallet = perObject((moved: readonly Moved[]) => {
  const lines: (Leg & { at: Time; on: string | undefined })[] = [];
  for (const { at, on, legs } of moved) {
    for (const leg of legs) if (leg.where === 'wallet') lines.push({ ...leg, at, on });
  }
  return lines;
});
const lit = kept(readable);
const isBehind = perLens(() => createBehind(ONE));
const turnsOf = perLens(() => ({ whose: '', count: 0 }));
/** Another person stands here, also one whose past nobody can read: what was remembered of the wallet goes, even when the one before comes back. */
const turns = derive((get): number => {
  const [turn, whose] = [turnsOf(), whichOne(get)];
  if (turn.whose !== whose) [turn.whose, turn.count] = [whose, turn.count + 1];
  return turn.count;
});
const walletIn = ({ places }: Pick<Have, 'places'>) => places.find((one) => one.where === 'wallet');
/** The wallet had answered and doesn't now, so what lies there is what it said last. */
const isOld = (one: Pick<Have, 'places'>): boolean => walletIn(one)?.read === 'old';
/** What is on its way into the wallet can't be read, so it can be missing beside a list that has it already. */
const isBlind = ({ gaps }: Pick<Have, 'gaps'>): boolean => gaps.some((one) => one.id === 'between');
/** The wallet and the lists of what moved in it don't agree yet: one of them knows of a move before the other. A time: until then a list lacks one for good. */
const behind = derive((get): boolean | Time => {
  const [lists, seen] = [get(listed), answer(get(have))];
  if (!has(lists) || !has(seen) || seen.value.copied) return false;
  // A network that isn't in the total is left out on both sides, as in the past itself, and the others are compared all the same. One that had answered
  // still stands there with what it said (`stands.ts`).
  const dark = darkOf(get, new Set(hiddenIn(seen.value).map((one) => one.id)));
  const lines = inWallet(lit({ moved: lists.value.moved, dark }));
  const lies = seen.value.holdings.flatMap(({ where, asset, amount, value }) => {
    const [much, worth] = [dec(amount) ?? ZERO, dec(value)];
    // a coin whose price isn't here right now still lies there, and one that no list follows needs no comparing
    if (where !== 'wallet' || (worth === null && !lines.some((one) => one.asset === asset))) return [];
    return [{ asset, amount: much, each: isDollar(asset) ? ONE : worth !== null && much > ZERO ? ratio(worth, much) : null }];
  });
  // a list that answers for the first time brings its whole past along, and that is no move
  const silent = lists.value.gaps.map((one) => one.words);
  return isBehind()(
    [get(turns), dark, ...silent].join('\n'),
    lies,
    lines,
    undefined,
    walletIn(seen.value)?.at,
    isOld(seen.value) || isBlind(seen.value),
    // each network that answers now is as new as its own answer, however long ago another one last said something
    new Map(wallet(get).flatMap(({ name, coins }): [string, Time][] => (has(coins) ? [[name, coins.at]] : []))),
  );
});
const openIn = (held: readonly VenuePosition[]): Scaled =>
  sumOf(held.map((one) => positive(times(dec(one.size) ?? ZERO, dec(one.markPrice) ?? ZERO))));
/**
 * Everything the lists tell has to explain the dollars that lie in the trading account now: what nothing explains of them, and null when a move is missing.
 * `traded`: what was bought and sold since the exchange's record, for the result of that isn't in it yet.
 */
function driftNow(
  there: readonly Moved[],
  holdings: readonly Holding[],
  held: readonly VenuePosition[],
  all: VenueAccountHistory,
  { traded = ZERO, interest = '0' }: { readonly traded?: Scaled; readonly interest?: string | undefined } = {},
): Scaled | null {
  const dollars = sumOf(
    holdings.filter((one) => one.where === 'trading' && !one.onItsWay && isDollar(one.asset)).map((one) => dec(one.amount) ?? ZERO),
  );
  // no list tells of interest before it is paid, so it is explained and still belongs to what lately came
  const unpaid = dec(interest) ?? ZERO;
  const told = sub(dollars, unpaid);
  const open = add(openIn(held), traded);
  const pnl = pnlOf(all);
  const [first, last] = [dec(pnl[0]?.value) ?? ZERO, dec(pnl.at(-1)?.value) ?? ZERO];
  const began = all.accountValue.known ? all.accountValue.value[0] : undefined;
  const drift =
    // the record counts from nothing, also where its first point already holds the first trade
    driftOf(told, { at: -Infinity, worth: ZERO, made: last }, there, open) ??
    // an account that didn't start empty, such as one with play money: from what the exchange recorded first
    (began ? driftOf(told, { at: Date.parse(began.at), worth: dec(began.value) ?? ZERO, made: sub(last, first) }, there, open) : null);
  return drift === null ? null : add(drift, unpaid);
}
/**
 * Whether the exchange's lists explain what lies in the trading account. If they don't, money left that no list tells of, and profit from before it reads
 * as if it still lay there. Asks for the exchange's record, so only somebody with something to say about it reads this.
 */
export const explained = derive((get): boolean | 'loading' => {
  const [lists, seen, held, all] = [get(listed), answer(get(have)), account.heldPositions(get), account.historyOf(get, 'all')];
  if ([lists, seen, held, all].some((one) => !has<unknown>(one) && one.missing === 'loading')) return 'loading';
  if (!has(lists) || !has(seen) || !has(held) || !has(all) || !all.value.pnl.known) return false;
  if (lists.value.gaps.some((one) => one.of === 'trading')) return false;
  const until = Date.parse(all.value.pnl.value.at(-1)?.at ?? '');
  const traded = lists.value.fills.filter((one) => !(Date.parse(one.filledAt) <= until));
  const worth = sumOf(traded.map((one) => times(dec(one.amount) ?? ZERO, dec(one.price) ?? ZERO)));
  return (
    driftNow(cameIn(lists.value.moved), seen.value.holdings, held.value, all.value, { traded: worth, interest: seen.value.interest }) !==
    null
  );
});
const reached = kept(({ moved, passages }: Pick<Listed, 'moved' | 'passages'>) => cameBefore(moved, passages));
function groundNow(key: string, firstOnly: boolean) {
  const [range, asked] = key.split(' ') as [Range, Of];
  /** `one`: the account's own worth counts all its dollars. */
  const recorded = kept(({ whole, moved, one, ...rest }: Records & { [of: number]: VenueAccountHistory }) => {
    const all = Object.values<VenueAccountHistory>(rest).filter(({ pnl }) => pnl.known);
    return madeOf(all.map(pnlOf), pnlOf(whole), (i) => (one ? aheadOf(all[i]!, whole, moved) : ZERO));
  });
  const wrote = kept(({ open, ...rest }: { open: Scaled } & { [of: number]: VenueAccountHistory }): Said => {
    const all = Object.values<VenueAccountHistory>(rest);
    return {
      at: new Map(all.flatMap(({ whole }) => (whole?.known ? [...saidIn(whole.value)] : []))),
      of: new Set(all.flatMap((one) => pnlOf(one).map(({ at }) => Date.parse(at)))),
      within: open,
    };
  });
  const seenOnly = kept(readable);
  const dollarsOf = perObject((moved: readonly Moved[]) =>
    moved.map((one) => ({ ...one, legs: one.legs.filter((leg) => isDollar(leg.asset)) })),
  );
  return derive((get): Answer<Ground> => {
    const [lists, seen] = [get(listed), answer(get(have))];
    const {
      summary: now,
      held,
      history,
    }: There = neverThere(get) ?? {
      summary: account.summary(get),
      held: account.heldPositions(get),
      history: (one) => account.historyOf(get, one),
    };
    const of = asked !== 'trading' && has(seen) && seen.value.copied ? 'place' : asked;
    const all = history('all');
    // Start with the full record. The finer points only matter if they could reach an earlier move.
    const written = firstOnly ? [all] : RECORDS[range].map(history);
    const parts: readonly Answer<unknown>[] = [lists, seen, now, held, all, ...written];
    for (const one of parts) if (!has(one)) return one;
    if (!has(lists) || !has(seen) || !has(now) || !has(held) || !has(all)) return LOADING;
    // A statement lists what came in and went, so it needs every list. A line needs only those of the places where something lies.
    const empty = of === 'everything' ? emptyOf(get, lists.value) : [];
    const gap = lists.value.gaps.find((one) => (!atExchange(of) || one.of === 'trading') && !empty.includes(one));
    if (gap) return { missing: 'unread', why: `${gap.words}.` };
    // On paper what came there would stand as a correction while its list is away, and a month that ends then keeps it for good.
    const away = of === 'recorded' && seen.value.holdings.some((one) => one.where === 'orders') ? lists.value.orders?.unread : null;
    if (away) return { missing: 'unread', why: `${away}.` };
    if (get(unlisted)) return LOADING;
    if (!all.value.pnl.known) return { missing: 'unread', why: 'The exchange doesn’t report your trading PnL.' };
    const { everything, holdings } = seen.value;
    const hidden = hiddenIn(seen.value);
    const unread = hidden.map((one) => `${one.words}, so it isn’t counted here.`);
    // The exchange counts borrowed dollars into its worth, for they stand behind trades. Theirs is what is left without them, and what is lent out. Where the
    // account has two sides, both lie on the other one.
    const isOneSided = coinName(now.value.asset) === now.value.asset;
    const gross = dec(account.worthNow(now.value));
    const equity = gross === null ? null : isOneSided ? add(gross, dec(seen.value.beside ?? '0') ?? ZERO) : gross;
    if (
      equity === null ||
      (!atExchange(of) && everything === null) ||
      (of === 'place' && seen.value.places.some((one) => one.where === 'trading' && one.read === 'unknown'))
    )
      return { missing: 'unread', why: 'Your current balance is unknown, and so is its change.' };

    const { moved } = lists.value;
    const known = reached({ moved, passages: lists.value.passages });
    const there = cameIn(moved);
    const here = holdings.filter((one) => one.where === 'trading' && !one.onItsWay);
    const drift = driftNow(there, holdings, held.value, all.value, { interest: seen.value.interest });
    // On paper the lists alone say what a month that is over was worth, as on the day it was told.
    const said =
      of === 'recorded'
        ? undefined
        : wrote({ open: byPrice(openIn(held.value)), ...[all, ...written].flatMap((one) => (has(one) ? [one.value] : [])) });

    const time = Date.now();
    const silent = !atExchange(of) && spent(get, holdings);
    // On paper it stays outside, however little lies there: `months-spending.ts` lays all of it over the month. Also after everything came
    // back from it, or a month that is over would be counted anew with it.
    const inSpending = holdings.some((one) => one.where === 'spending' && (dec(one.value) ?? ZERO) !== ZERO);
    const without = of === 'recorded' && (inSpending || usesSpending(moved));
    const only: Pick<PastIn, 'only'> = atExchange(of)
      ? { only: ['trading'] }
      : without
        ? { only: ['trading', 'wallet', 'savings', 'protected', 'ideas', 'orders'] }
        : {};
    const dark = atExchange(of) ? '[]' : darkOf(get, new Set(hidden.map((one) => one.id)));
    const counted = of === 'trading' ? dollarsOf(there) : seenOnly({ moved: atExchange(of) ? there : known, dark });
    const lying = of === 'place' ? here : without ? holdings.filter((one) => one.where !== 'spending') : holdings;
    const aside = without ? sumOf(holdings.map((one) => (one.where === 'spending' ? (dec(one.value) ?? ZERO) : ZERO))) : ZERO;
    const counts: PastIn['has'] =
      of === 'trading'
        ? [{ where: 'trading', asset: now.value.asset, amount: equity }]
        : lying.flatMap((one) => {
            const value = dec(one.value);
            return value === null ? [] : countsAs(one, value, () => unexplained(one.where, holdings, known), lists.value.passages);
          });
    // a coin that is only known by its name never has a price, and no move of it counts
    const unpriced = seen.value.gaps.flatMap(({ id, where, asset }) =>
      where !== null && asset !== null && /^price-(?!.*-unsure$)/.test(id) ? [{ where, asset }] : [],
    );
    const trades = held.value.map((one): Open => ({
      market: one.symbol,
      size: (one.side === 'short' ? -1n : 1n) * positive(dec(one.size) ?? ZERO),
      mark: dec(one.markPrice),
    }));
    const records = recorded({
      whole: all.value,
      moved: there,
      one: now.value.whole === undefined,
      ...written.flatMap((one) => (has(one) ? [one.value] : [])),
    });
    const inside = records.filter((one) => one.at > time - LONG[range]);
    const late = parts.some((one) => has(one) && one.late);
    const savings = of === 'recorded' && countsPersonal() ? inSavings(get) : null;
    const grown = savings && has(savings) ? savings.value.grown : undefined;
    const unseen = of === 'recorded' ? unseenIn(lying, (one) => unexplained(one.where, holdings, known), lists.value.passages) : [];
    const unsaid = of === 'recorded' ? unlistedIn(lying, (one) => unexplained(one.where, holdings, known)) : [];
    return {
      value: {
        time,
        ...(grown === undefined ? {} : { grown }),
        unseen,
        unlisted: unsaid,
        lists: lists.value,
        holdings: lying,
        records,
        dense: isClose(
          inside.map((one) => one.at),
          range,
        ),
        trades,
        together: held.value.length === 0 || Math.abs(now.at - held.at) <= AT_ONCE,
        end: dec(all.value.pnl.value.at(-1)?.value) ?? ZERO,
        silent,
        partial: unread.length > 0 || empty.length > 0,
        of,
        in: {
          now: time,
          has: counts,
          unpriced,
          worth: of === 'trading' ? equity : of === 'place' ? sumOf(counts.map((one) => one.value ?? ZERO)) : sub(dec(everything)!, aside),
          moved: counted,
          drift,
          ...(said ? { said } : {}),
          // a place that nobody can read isn't in the total, and so not in its change either
          notes: [
            ...(atExchange(of) ? [] : [...unread, ...empty.map((one) => `${one.words}, so it isn’t counted here.`)]),
            ...(without ? [WITHOUT_SPENDING] : silent ? [SPENDING_AS_NOW] : []),
            ...(!atExchange(of) && isUnlisted('protected', holdings, moved) ? [PROTECTED_AS_NOW] : []),
            ...(!atExchange(of) && isUnlisted('ideas', holdings, moved) ? [IDEAS_AS_NOW] : []),
            ...(!atExchange(of) && grown === undefined && isUnlisted('savings', holdings, moved) ? [SAVINGS_AS_NOW] : []),
            ...(!atExchange(of) && isOlderInOrders(holdings, moved) ? [of === 'recorded' ? ORDERS_ALWAYS : ORDERS_AS_NOW] : []),
            ...Object.entries(NOT_COUNTED).flatMap(([words, places]) =>
              moved.some((one) => one.beside !== undefined && places.includes(one.beside)) ? [words] : [],
            ),
          ],
          ...only,
        },
      },
      at: Math.min(lists.at, seen.at, now.at, all.at),
      ...(late ? { late } : {}),
    };
  });
}
const OLDER = 'The exchange’s history is older than your balance, so the cause of the change is unknown.';
const SILENT = 'Your wallet couldn’t be read after its last transfer, so the cause of the change is unknown.';
function groundFor(key: string, firstOnly = false) {
  const [now, of] = [groundNow(key, firstOnly), key.split(' ')[1] as Of];
  if (of === 'trading') return now;
  const lasts = perLens((): { one: { readonly whose: string; readonly is: Extract<Answer<Ground>, { value: Ground }> } | null } => ({
    one: null,
  }));
  return derive((get): Answer<Ground> => {
    const last = lasts();
    // the coins and whose turn it is are asked first and always: they remember since when each lies there, and for whom
    const [coins, , is, whose] = [get(coinsBehind), get(turns), get(now), whichOne(get)];
    // the wallet only once there is a past, also while the coins wait: before that nobody was told anything that has to stand
    const lags = has(is) && !atExchange(of) && get(behind) === true;
    const waits = has(is) && (coins || lags);
    if (waits && coins === 'over') return { missing: 'unread', why: OLDER, over: true };
    // the next read may be minutes away, so nobody is told that it is on its way
    const seen = lags ? answer(get(have)) : LOADING;
    const isSilent = has(seen) && isOld(seen.value);
    const isLate = coins === 'late' || isSilent || (has(seen) && isBlind(seen.value));
    // what was known before something moved is still true of every moment before it
    if (waits && last.one?.whose !== whose) return isSilent ? { missing: 'unread', why: SILENT } : LOADING;
    if (waits) {
      const was = last.one!.is;
      return { ...was, value: { ...was.value, lies: is.value.in.worth }, ...(isLate ? { late: true } : {}) };
    }
    last.one = has(is) ? { whose, is } : null;
    return is;
  });
}
const ground = perKey(groundFor);
const beginning = groundFor('ALL everything', true);
type Visit = ReturnType<typeof seenBy>;
const seenPrice = (visit: Visit, asset: string): Scaled | null =>
  visit ? marketsOf(asset).reduce<Scaled | null>((found, one) => found ?? visit.price(one) ?? null, null) : null;

/**
 * Asks for the candles of every coin that a range needs, as soon as the exchange has said what lies there and what was traded lately, and gives the coins.
 * Without them nothing of the range is known, and asked for only after the slowest of the lists and the wallet they were one more answer to wait for on
 * every return to Home (#20025). It asks for nothing that isn't asked for then anyway, and nothing is counted before everything else is here.
 */
function askCoins(get: Get, range: Range): ReadonlySet<string> {
  const [cash, lately] = [account.balances(get), account.readFills(get)];
  if (!has(cash) || !has(lately)) return new Set();
  const lie = cash.value.flatMap((one) => (dec(one.total) === ZERO ? [] : [coinName(one.asset)]));
  const moved = lately.value.flatMap(({ symbol, filledAt }) =>
    symbol.endsWith('-USDC') && Date.parse(filledAt) > beganBy(range) ? [symbol.slice(0, -'-USDC'.length)] : [],
  );
  const coins = new Set([...lie, ...moved].filter((one) => !isDollar(one)));
  pricesAt(get, coins, STEPS[range]);
  return coins;
}
/** Every moment of a range, for its line. The price of each coin all along it is a read of the exchange for each. */
export const pastFor = perKey((key) => {
  const range = key.split(' ')[0] as Range;
  const [steady, shared] = [steadyPrice(), steadyCloses()];
  const keeps = perLens((): { readonly way: WayKept; readonly still: Still; readonly betweenKept: BetweenKept } => ({
    way: {},
    still: { made: new Map() },
    betweenKept: {},
  }));
  const monthsOver = priceClock();
  /** On paper: a month that is over is counted with what it was counted with when it was told. */
  const paper = key === 'ALL recorded';
  const priceThen = kept(
    ({ visit, price, pinned }: { visit: Visit; price: Price; pinned: Pins | null }): Price =>
      (asset, at) =>
        pinned?.price(asset, at) ?? (at === visit?.at ? seenPrice(visit, asset) : null) ?? price(asset, at),
  );
  return live<Past>(whichOne, (get): Answer<Past> => {
    const { way, still, betweenKept } = keeps();
    const on = get(ground(key));
    if (!has(on)) {
      if (on.missing === 'loading' && key !== `${range} trading`) askCoins(get, range);
      return on;
    }
    const { time, lists, records, dense, trades, together, end, of, lies, grown, unseen, unlisted, in: all } = on.value;
    const { drift, has: counts, moved } = all;
    const coins = [
      ...new Set([...counts.map((one) => one.asset), ...[...unseen, ...unlisted].map((one) => one.asset), ...assetsIn(moved)]),
    ].filter((one) => !isDollar(one));
    const pricesRead = (over: boolean) => {
      const held = pricesOf(get, range, trades, lists.moved, time, dense, shared);
      return {
        ...held,
        price: pricesAt(get, coins, STEPS[range], true, steady, over),
        paid: paidAt(get, lists.moved, over),
        waiting: held.waiting && !over,
      };
    };
    let read = pricesRead(false);
    const isOver = paper && monthsOver(get, read.price === 'loading' || read.paid === 'loading' || read.waiting);
    if (isOver) read = pricesRead(true);
    const { price, paid, closes, waiting, partial } = read;
    const pinned = paper ? get(pins) : null;
    if (price === 'loading' || paid === 'loading' || pinned === 'loading') return LOADING;
    const visit = seenBy(get);
    const costs = priceThen({ visit, price, pinned });
    const made =
      drift === null
        ? records
        : stands(
            between(
              { now: time, made: records, drift, open: trades, moved: lists.moved, closes, every: STEPS[range][1], seen: visit },
              betweenKept,
            ),
            { now: time, records, end, together, still, whose: whichOne(get) },
          );
    const past = pastOf(
      {
        ...all,
        made: pinned ? pinnedIn(made, pinned, end) : made,
        known: atExchange(of) ? [] : reaches(get, lists, time, range),
        price: costs,
        paid,
        ...(paper ? { end } : {}),
        ...(pinned ? { keptAt: [...pinned.made.keys()] } : {}),
      },
      way,
    );
    if ('why' in past) return { missing: 'unread', why: past.why, ...overBy(past.why) };
    const estimated = paper ? estimatedIn(get, lists.moved, moved, all.only, isOver) : [];
    const older = of === 'everything' && firstMove(lists.moved) < past.moments[0]!.t - HOLE[range];
    // the first month that is kept begins where the past does: not where a price is missing for a while
    const early = 'unpriced' in past && pinned?.made.size === 0;
    // nor is one kept that begins where a payment is missing: its list can still tell of it
    const lacks = typeof get(behind) === 'number';
    const left = paper && (partial || on.value.partial || early || lacks || anySilent(get, coins, STEPS[range]));
    return {
      ...on,
      value: {
        ...past,
        ...(unseen.length > 0 ? { moments: atTheirTime(past.moments, unseen, { price: costs, last: pinned?.last ?? null }) } : {}),
        ...(waiting ? { waiting } : {}),
        ...(older ? { older } : {}),
        ...(estimated.length > 0 ? { estimated } : {}),
        ...(left ? { partial: true } : {}),
        ...(paper ? { costs: { coins, price: costs }, unlisted } : {}),
        ...(lies === undefined ? {} : { lies }),
        ...(grown === undefined ? {} : { grown }),
      },
    };
  });
});

/** Nearer than this to the moment at which they last looked, the prices they saw are the prices of that moment. */
const LOOKED = 5 * 60_000;
/**
 * The last 24 hours by their two ends, and the moment at which they last looked: what each coin cost then is in the exchange's own day and in that
 * visit, so nothing has to be read for each coin. Null: a price it needs is in neither, and only the whole line can tell.
 */
const ends = perKey((of) => {
  const steadyPaid = steadyPrice();
  const steadyShared = steadyCloses();
  const sinceUnpriced = kept(({ moved, startAt }: { moved: readonly Moved[]; startAt: Time }) =>
    unpriced(moved.filter((one) => one.at > startAt)),
  );
  const sinceCoins = kept(({ moved, startAt }: { moved: readonly Moved[]; startAt: Time }): readonly string[] => [
    ...new Set(moved.flatMap((one) => (one.at > startAt ? one.legs.filter((leg) => !isDollar(leg.asset)).map((leg) => leg.asset) : []))),
  ]);
  interface LastPrice {
    readonly startAt: Time;
    readonly inHole: boolean;
    readonly looked: Visit;
    readonly dayAgos: ReadonlyMap<string, Scaled | null>;
    readonly fn: Price;
  }
  const keeps = perLens((): { readonly way: WayKept; readonly betweenKept: BetweenKept; price: LastPrice | null } => ({
    way: {},
    betweenKept: {},
    price: null,
  }));
  const steadyEndsPrice = (startAt: Time, inHole: boolean, looked: Visit, dayAgos: ReadonlyMap<string, Scaled | null>): Price => {
    const mine = keeps();
    const lastPrice = mine.price;
    const sameAgos = (was: ReadonlyMap<string, Scaled | null>) =>
      was.size === dayAgos.size && [...dayAgos].every(([asset, value]) => was.has(asset) && Object.is(was.get(asset), value));
    if (
      !lastPrice ||
      lastPrice.startAt !== startAt ||
      lastPrice.inHole !== inHole ||
      lastPrice.looked !== looked ||
      !sameAgos(lastPrice.dayAgos)
    ) {
      const price: LastPrice = {
        startAt,
        inHole,
        looked,
        dayAgos,
        fn: (asset, at) =>
          at === startAt
            ? inHole
              ? (dayAgos.get(asset) ?? null)
              : null
            : looked && Math.abs(at - looked.at) <= LOOKED
              ? seenPrice(looked, asset)
              : null,
      };
      mine.price = price;
      return price.fn;
    }
    return lastPrice.fn;
  };
  return derive((get): Answer<Past | null> => {
    const { way, betweenKept } = keeps();
    const on = get(ground(`1D ${of}`));
    if (!has(on)) return on;
    const { time, lists, records, trades, of: counted, in: all } = on.value;
    const from = time - LONG['1D'];
    const start = records.findLast((one) => one.at <= from) ?? records[0];
    if (all.drift === null || !start) return { ...on, value: null };
    const [visit, now] = [seenBy(get), answer(get(quotes))];
    const paid = pricesAt(get, sinceUnpriced({ moved: lists.moved, startAt: start.at }), STEPS.ALL, false, steadyPaid);
    const looked = visit && visit.at > start.at ? visit : null;
    const shared = looked ? pricesOf(get, '1D', trades, lists.moved, time, true, steadyShared) : null;
    if (paid === 'loading' || (!has(now) && now.missing === 'loading') || shared?.waiting) return LOADING;
    const made =
      looked && shared
        ? between(
            {
              now: time,
              made: records,
              drift: all.drift,
              open: trades,
              moved: lists.moved,
              closes: shared.closes,
              every: null,
              seen: looked,
            },
            betweenKept,
          )
        : records;
    const nearest = looked && made.reduce((a, b) => (Math.abs(b.at - looked.at) <= Math.abs(a.at - looked.at) ? b : a), start);
    const inHole = Math.abs(start.at - from) <= HOLE['1D'];
    const dayAgos = new Map<string, Scaled | null>();
    if (inHole) {
      const known = has(now) ? now.value : {};
      const dayAgo = (asset: string): Scaled | null => {
        const one = known[marketsOf(asset).find((id) => known[id]) ?? ''];
        const [mark, change] = [dec(one?.mark), dec(one?.change24h)];
        return mark === null || change === null || change <= -ONE ? null : ratio(mark, add(ONE, change));
      };
      for (const one of all.has) if (!isDollar(one.asset) && !dayAgos.has(one.asset)) dayAgos.set(one.asset, dayAgo(one.asset));
      for (const asset of sinceCoins({ moved: all.moved, startAt: start.at })) if (!dayAgos.has(asset)) dayAgos.set(asset, dayAgo(asset));
    }
    const past = pastOf(
      {
        ...all,
        made: made.filter((one) => one === start || one.at === start.at || one === nearest),
        known: atExchange(counted) ? [] : reaches(get, lists, time, '1D'),
        price: steadyEndsPrice(start.at, inHole, looked, dayAgos),
        paid,
      },
      way,
    );
    return { ...on, value: 'why' in past || past.moments[0]!.t !== start.at ? null : past };
  });
});
const partOf = <T>(work: (past: Past, range: Range) => T) =>
  perKey((key) =>
    live<T>(whichOne, (get) => {
      const now = answer(get(pastFor(key)));
      return has(now) ? { ...now, value: work(now.value, key.split(' ')[0] as Range) } : now;
    }),
  );

const points = partOf((past, range): readonly Point[] =>
  holed(
    within(past, range).map((one) => ({
      t: one.t,
      v: Number(str(one.worth)),
      ...(past.older && one === past.moments[0] ? { gap: true as const } : {}),
    })),
    HOLE[range],
  ),
);
/** The first moment of the last 24 hours, or why nobody knows it. Null: only the whole line can tell. */
const dayBegan = perKey((of) =>
  derive((get): Answer<{ readonly first: Moment; readonly past: Past } | null> => {
    const now = get(ends(of));
    if (!has(now) || now.value === null) return now as Answer<null>;
    const first = within(now.value, '1D')[0]!;
    return { ...now, value: unread(now.value, '1D') === null ? { first, past: now.value } : null };
  }),
);
/** How long after a trade the exchange's record of a new account can still come to hold it. */
const CATCHES_UP = 120_000;
/** Whether a moment is over. It says so by itself when it is, also where no price and no answer comes meanwhile. */
const isOver = perKey((at): Store<boolean> => {
  const left = () => Number(at) - Date.now();
  return {
    read: () => left() <= 0,
    watch(tell) {
      let ends: ReturnType<typeof setTimeout>;
      // a timer can ring a moment early
      const rings = () => {
        if (left() > 0) ends = setTimeout(rings, left() + 1);
        else tell();
      };
      if (left() <= 0) return () => undefined;
      ends = setTimeout(rings, left() + 1);
      return () => clearTimeout(ends);
    },
  };
});
/** Where the last 24 hours surely begin: what lies in the hole before it is of yesterday. */
const dayFrom = (now: Time): Time => now - LONG['1D'] + HOLE['1D'];
const tradesUntil = (moved: readonly Moved[], until: Time): readonly Moved[] =>
  moved.filter(({ kind, where, at }) => (kind === 'perp' || kind === 'spot') && where !== 'orders' && at <= until);
/** What stays out for good of a sum that begins at `first`. `gone`: the trades before it. `before`: they had traded earlier still. */
function missedOf(gone: readonly Moved[], before: boolean, first: Moment, last: Moment): Missed {
  const from = first.t < last.t ? first.t : null;
  const held = new Map<string, Scaled>();
  const began = new Set<string>();
  for (const { id, at, market, traded } of [...gone].sort((a, b) => a.at - b.at)) {
    const was = traded ? (traded.before ?? held.get(traded.market) ?? ZERO) : ZERO;
    if (was === ZERO) began.add(traded ? id : `${market} ${at}`);
    if (traded) held.set(traded.market, add(was, traded.size));
  }
  // of a trade that went on after that moment the sum holds the rest
  const isWhole = from === null || [...held.values()].every((one) => one === ZERO);
  return { from, trade: !before && began.size === 1 && isWhole ? Math.min(...gone.map((one) => one.at)) : null };
}
/**
 * What changed from the first moment of a range until now, and whether they traded in the last 24 hours but not after it. The exchange's record of a new
 * account can be younger than that trade, or so young that only this very moment is left of it: from now until now nothing changed, just after
 * somebody lost $59.23 (a walk, 28 Dec 2026). What lies in the hole where the day itself begins is of yesterday, for every account. Some records never reach
 * back to that trade: then it said "Checking…" until the trade was a day old (#19837), so after two minutes it says from when it is counted.
 */
function spanFrom(get: Get, key: string, [first, last]: readonly [Moment, Moment], note: string | null): Span {
  const on = get(ground(key));
  const trades = has(on) ? tradesUntil(on.value.in.moved, first.t) : [];
  const gone = trades.filter(({ at }) => at > dayFrom(last.t));
  const lies = has(on) ? on.value.lies : undefined;
  const span: Span = { first, last, note, ...(lies === undefined ? {} : { lies }) };
  if (gone.length === 0) return span;
  if (!get(isOver(String(Math.max(...gone.map(({ at }) => at)) + CATCHES_UP)))) return { ...span, misses: true };
  return { ...span, misses: missedOf(gone, gone.length < trades.length, first, last) };
}
const lastDay = perKey((of) =>
  derive((get): Answer<Span | null> => {
    if (!isHere(get, beganBy('1D'))) return LOADING;
    const day = get(dayBegan(of));
    if (!has(day) || day.value === null) return day as Answer<null>;
    const { first, past } = day.value;
    return { ...day, value: spanFrom(get, `1D ${of}`, [first, past.moments.at(-1)!], past.note) };
  }),
);
/**
 * The coins, each with what it did in the last 24 hours by the same count as the sum of that day, so that the two never say two things. Of one that was
 * sold in part the sum also counts the sale, and the coins that are left say only what they did.
 */
export const holdings: Live<readonly Holding[]> = live(account.whose, (get) => {
  const [rows, day] = [answer(get(own)), get(lastDay('everything'))];
  if (!has(rows)) return rows;
  if (!has(day) && day.missing === 'loading') return { ...rows, value: rows.value.map((one) => ({ ...one, day: null })) };
  const by = has(day) && day.value ? changeIn(day.value).by : undefined;
  if (!by) return rows;
  const at = ({ where, asset }: Pick<Holding, 'where' | 'asset'>) => `${where} ${asset}`;
  const [count, made] = [new Map<string, number>(), new Map(by.map((one) => [at(one), { day: one.made, dayExact: one.exact }]))];
  // the sum holds nothing of a coin that lies there since nobody knows when, and that isn't "it made nothing"
  const lists = get(listed);
  const isUnknown = (one: Holding): boolean => {
    if (one.day !== null || !has(lists)) return false;
    const { moved, passages } = lists.value;
    return sinceNobodyKnows(one, () => unexplained(one.where, rows.value, reached({ moved, passages })), passages) > ZERO;
  };
  for (const one of rows.value) count.set(at(one), (count.get(at(one)) ?? 0) + 1);
  // of a coin that is partly on its way the count is of both parts together
  return {
    ...rows,
    value: rows.value.map((one) =>
      !one.sold && count.get(at(one)) === 1 && made.has(at(one)) && !isUnknown(one) ? { ...one, ...made.get(at(one))! } : one,
    ),
  };
});
/**
 * The same for the last 24 hours, where their two ends won't tell (`ends`): the exchange's record has nothing near their beginning, as on somebody's first
 * day, and what a coin cost at its first moment is only in the candles. Then the whole line is worked out, and that needs those of the open trades too.
 */
function askDay(get: Get): void {
  const [day, held, lately] = [account.historyOf(get, 'day'), account.heldPositions(get), account.readFills(get)];
  if (!has(day) || !has(held) || !has(lately)) return;
  const from = Date.now() - LONG['1D'];
  const recorded = pnlOf(day.value).map((one) => Date.parse(one.at));
  const start = recorded.findLast((at) => at <= from) ?? recorded[0];
  if (start === undefined || Math.abs(start - from) <= HOLE['1D']) return;
  // without a coin a younger record is enough by itself
  if (askCoins(get, '1D').size === 0 && start > from) return;
  const inside = recorded.filter((at) => at > from);
  // where the exchange's own record is close enough, the open trades need no candles
  if (isClose(inside, '1D')) return;
  const open = held.value.map((one) => one.symbol);
  const traded = lately.value.filter((one) => one.symbol.endsWith('-PERP') && Date.parse(one.filledAt) > beganBy('1D'));
  const all = [...new Set([...open, ...traded.map((one) => one.symbol)])];
  // of more than that only some get their own, and which ones only the whole list says
  for (const market of all.length > MOST_OWN ? open.slice(0, MOST_OWN) : all) ownCloses(get, market, STEPS['1D']);
}
/** What a move between two of their own wallets added to the one whose list has it, at the prices of that time. */
export function worthOf(get: Get, one: Moved): Scaled {
  const price = paidAt(get, [one]);
  return price === 'loading' ? ZERO : (partsOf(one, price)?.crossed ?? ZERO);
}
/** What happened in a range, by its two ends. Everything that is told of a range comes from here, also the sum over several wallets (`together.ts`). */
export const spans = perKey((key) =>
  live<Span>(whichOne, (get): Answer<Span> => {
    const range = key.split(' ')[0] as Range;
    if (!isHere(get, beganBy(range))) return LOADING;
    if (key === '1D everything' || key === '1D place') {
      const day = get(lastDay(key.slice(3)));
      if (!has(day)) {
        if (day.missing === 'loading') askDay(get);
        return day;
      }
      if (day.value) return { ...day, value: day.value };
    }
    const now = answer(get(pastFor(key)));
    if (!has(now)) return now;
    const why = unread(now.value, range);
    // prices that are still on their way aren't missing
    if (why !== null) return now.value.waiting ? LOADING : { missing: 'unread', why, ...overBy(why) };
    const rows = within(now.value, range);
    return { ...now, value: spanFrom(get, key, [rows[0]!, rows.at(-1)!], now.value.note) };
  }),
);
const changes = perKey((key) => live<Change>(whichOne, (get) => map(answer(get(spans(key))), changeIn)));

/** The coins that fees were paid in and that don't say themselves what they were worth. */
const feesUnpriced = perObject((moved: readonly Moved[]) =>
  unpriced(moved.flatMap((one) => (one.fee ? [{ ...one, legs: [one.fee], fee: null }] : []))),
);
/** `fees` of the change of everything, the same sum, without waiting for the price history of every coin that was ever held. */
export const fees = perKey((range) =>
  live<Dec>(whichOne, (get): Answer<Dec> => {
    // a fee needs no funding, so nothing older is waited for
    if (!isHere(get, Date.now())) return LOADING;
    const on = get(ground(`${range} everything`));
    if (!has(on)) return on;
    const { time, lists, records, of, in: all } = on.value;
    const paid = pricesAt(get, feesUnpriced(lists.moved), STEPS.ALL);
    if (paid === 'loading') return LOADING;
    const sum = feesBefore(
      { ...all, made: records, known: atExchange(of) ? [] : reaches(get, lists, time, range as Range), paid },
      range as Range,
    );
    // a new account's record can begin only after its first trade: then what that trade cost isn't in this sum, and "no fees" would be wrong
    const isAfter = tradesUntil(lists.moved, records[0]?.at ?? time).some(({ at }) => at > dayFrom(time));
    if (sum !== null && !isAfter) return { ...on, value: str(sum) };
    const whole = answer(get(changes(`${range} everything`)));
    if (has(whole) && whole.value.misses) {
      const missed = missedIn(whole.value);
      return missed ? { missing: 'unread', why: missedWords(missed) } : LOADING;
    }
    return has(whole) ? { ...whole, value: whole.value.fees } : whole;
  }),
);

/** From when on anything of theirs is known, without the price of a single coin. */
export const began = live<Time | null>(whichOne, (get): Answer<Time | null> => {
  const on = get(beginning);
  if (!has(on)) return on;
  const all = account.historyOf(get, 'all');
  const worth = has(all) && all.value.accountValue.known ? all.value.accountValue.value : [];
  const held = worth.find((one) => (dec(one.value) ?? ZERO) > ZERO);
  const { moved } = on.value.lists;
  const first = Math.min(firstMove(atExchange(on.value.of) ? atTrading(cameIn(moved)) : moved), held ? Date.parse(held.at) : Infinity);
  const known = atExchange(on.value.of) ? [] : reaches(get, on.value.lists, on.value.time);
  // A month can reach further back than the full record, but never move the start before the first money.
  const history = first < (on.value.records[0]?.at ?? 0) ? get(ground('ALL everything')) : on;
  if (!has(history)) return history;
  return {
    ...history,
    value: first === Infinity ? null : Math.max(first, history.value.records[0]?.at ?? 0, ...known.map((one) => one.from)),
  };
});

/** Whether the exchange counts spot and futures dollars as one: then its own record of the account holds only a part of it. */
const joined = derive((get) => {
  const now = account.summary(get);
  return has(now) ? now.value.whole !== undefined : null;
});
const recorded = perKey((range): Live<readonly Point[]> => {
  const [own, whole] = [account.worth(range as Range), points(`${range} trading`)];
  return derive((get) => (get(joined) === null ? { is: 'loading' } : get(get(joined) ? whole : own)));
});
/** Where the lists can't tell the coins' past, the exchange's own record stands, but only for somebody who has none there: with coins it would be another sum. */
const placed = perKey((range): Live<readonly Point[]> => {
  const whole = points(`${range} place`);
  return derive((get) => {
    const [now, seen] = [get(whole), answer(get(have))];
    if (now.is !== 'unknown' || !has(seen)) return now;
    const summary = account.summary(get);
    if (has(summary) && summary.value.dexEquity) return now;
    return seen.value.holdings.some((one) => one.where === 'trading' && !isDollar(one.asset)) ? now : get(recorded(range));
  });
});
const whole = perKey((range): Live<readonly Point[]> => {
  const all = points(`${range} everything`);
  return derive((get) => {
    const now = answer(get(have));
    if (!has(now) || !now.value.copied) return get(all);
    const [line, read] = [get(placed(range)), copyReadAt(get)];
    return read !== null && 'value' in line ? { ...line, value: joinedUntil(line.value, read) } : line;
  });
});
export const worth = (range: Range, of: Of = 'trading'): Live<readonly Point[]> =>
  of === 'everything' ? whole(range) : of === 'place' ? placed(range) : recorded(range);
export const change = (range: Range, of: Of = 'trading'): Live<Change> => changes(`${range} ${of}`);

const nearestTo = (rows: readonly Moment[], at: Time): Moment | undefined =>
  rows.reduce<Moment | undefined>((a, b) => (a && Math.abs(b.t - at) > Math.abs(a.t - at) ? a : b), undefined);
/** From the start of the range until the moment nearest to `until`. Null where nothing is known of that time. */
export function changeUntil(range: Range, until: Time, of: Of = 'trading'): Change | null {
  const span = spanUntil(range, until, of);
  return span && changeIn(span);
}
export function spanUntil(range: Range, until: Time, of: Of): Span | null {
  if (!isHere(readNow, beganBy(range))) return null;
  const now = pastFor(`${range} ${of}`).read();
  if ((now.is !== 'known' && now.is !== 'old') || unread(now.value, range) !== null) return null;
  const rows = within(now.value, range);
  const end = nearestTo(rows, until)!;
  // a day begins where the sum of the day does
  const day = range === '1D' && of === 'everything' ? dayBegan('everything').read() : LOADING;
  const first = (has(day) ? day.value?.first : null) ?? rows[0]!;
  return Math.abs(end.t - until) > HOLE[range] / 2 ? null : { first, last: end, note: now.value.note };
}
/** Whether something that the sum counts happened after the one moment, and no later than the other. */
const movedIn = (moved: readonly Moved[], after: Time, until: Time): boolean =>
  moved.some(({ kind, at }) => kind !== 'own' && kind !== 'apart' && at > after && at <= until);
/**
 * Where a sum since `from` begins: at the moment nearest to it. What happened between `from` and a later moment would be in no sum, while it is listed as
 * having happened since then (a stop of $36.49 beside "$0.00", #22003). So then it begins at the last moment before `from`. Where that one is too far
 * away too, or would count what happened before they left, it `lacks` something, and has to say from when it counts.
 */
function beginOf(rows: readonly Moment[], from: Time, moved: readonly Moved[], reach: number): { first: Moment; lacks: boolean } | null {
  const near = nearestTo(rows, from);
  if (!near || Math.abs(near.t - from) > reach) return null;
  if (!movedIn(moved, from, near.t)) return { first: near, lacks: false };
  const before = rows.findLast((one) => one.t <= from);
  return before && from - before.t <= reach && !movedIn(moved, before.t, from)
    ? { first: before, lacks: false }
    : { first: near, lacks: true };
}
/** From `from` until now, everything together, or from the nearest moment that is known. */
export const changeSince = (from: Time): Live<Change> => sinces(String(from));
const sinces = perKey((key) => live<Change>(whichOne, (get) => map(answer(get(spansSince(key))), changeIn)));
export const spansSince = perKey((key) =>
  live<Span>(whichOne, (get): Answer<Span> => {
    const from = Number(key);
    const range = (Object.keys(LONG) as Range[]).find((one) => Date.now() - from <= LONG[one])!;
    if (!isHere(get, from - HOLE[range])) return LOADING;
    const on = get(ground(`${range} everything`));
    const moved = has(on) ? on.value.in.moved : [];
    const lies = has(on) && on.value.lies !== undefined ? { lies: on.value.lies } : {};
    const short = get(ends('everything'));
    if (!has(short) && short.missing === 'loading') return short;
    if (has(short) && short.value) {
      const begin = beginOf(short.value.moments.slice(0, -1), from, moved, LOOKED);
      if (begin && !begin.lacks)
        return { ...short, value: { first: begin.first, last: short.value.moments.at(-1)!, note: short.value.note, ...lies } };
    }
    const now = answer(get(pastFor(`${range} everything`)));
    if (!has(now)) return now;
    const begin = beginOf(now.value.moments, from, moved, HOLE[range] / 2);
    const why = now.value.stopped ?? 'Some prices of that time are missing.';
    if (!begin) return now.value.waiting ? LOADING : { missing: 'unread', why, ...overBy(why) };
    const { first, lacks } = begin;
    const last = now.value.moments.at(-1)!;
    // the prices that tell of an earlier moment can still be on their way
    if (lacks && now.value.waiting) return LOADING;
    const span: Span = { first, last, note: now.value.note, ...lies };
    return { ...now, value: lacks ? { ...span, misses: { from: first.t < last.t ? first.t : null, trade: null } } : span };
  }),
);
