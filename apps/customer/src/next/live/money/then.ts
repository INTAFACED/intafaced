/** What everything was worth and what changed it, for the screens: `worth`, `change` and `changeUntil`. */
import type { MarketId, Change, Holding, Known, Live, Point, Range, Time } from '../../plug';
import { dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import * as account from '../account';
import { pastCandles, quotes } from '../market';
import { everyDay, everySlice } from '../markets/pasts';
import { lastVisit } from '../markets/visit';
import { answered, userId } from '../services';
import { derive, has, live, LOADING, perKey, type Answer, type Get } from '../store';
import { between, type BetweenIn, type Open } from './between';
import { closeAt, latest, near, ofCandles, ofDays, ofLine, type Closes } from './closes';
import { have } from './index';
import { listed, type Listed } from './lists';
import type { Leg, Moved } from './moved';
import { changeOf, driftOf, HOLE, holed, isDollar, madeOf, pastOf, unread, within, type Past, type PastIn } from './past';
import { spending, wallet } from './reads';

/** `recorded`: everything but Spending, whose past nobody keeps. For what has to be exact on paper. */
export type Of = 'trading' | 'everything' | 'recorded';

const LONG: Record<Range, number> = {
  '1D': 86_400_000,
  '1W': 7 * 86_400_000,
  '1M': 30 * 86_400_000,
  '3M': 91 * 86_400_000,
  '1Y': 365 * 86_400_000,
  ALL: Infinity,
};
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
      : { missing: 'unread', why: one.why };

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
  const now = answered(get(pastCandles(`${market} ${step}`)));
  return has(now) ? { ...now, value: once(now.value, (rows) => ofCandles(rows, ms, now.at)) } : now;
};
type Price = (asset: string, at: Time) => Scaled | null;
type ClosesBy = ReadonlyMap<string, readonly Closes[]>;
const priceOf =
  (by: ClosesBy): Price =>
  (asset, at) => {
    const all = by.get(asset) ?? [];
    return closeAt(all, at) ?? near(all, at)?.price ?? latest(all, at);
  };
/** The price of a coin at any moment that `step` reaches back to. A coin whose candles are still being read says `loading`. */
export function pricesAt(
  get: Get,
  coins: Iterable<string>,
  step: readonly [string, number],
  shared = false,
  made: (by: ClosesBy) => Price = priceOf,
): Price | 'loading' {
  const asks = [...coins];
  const priced = get(quotes);
  // which coins have a market comes with the quotes: before them no price is known, and none is missing yet
  if (asks.length > 0 && priced.is === 'loading') return 'loading';
  const known = 'value' in priced ? priced.value : {};
  const by = new Map<string, readonly Closes[]>();
  for (const asset of asks) {
    const market = marketsOf(asset).find((id) => known[id]);
    if (!market) continue;
    const now = ownCloses(get, market, step);
    if (!has(now) && now.missing === 'loading') return 'loading';
    by.set(asset, [...(has(now) ? [now.value] : []), ...(shared ? sharedCloses(get, market) : [])]);
  }
  return made(by);
}
const marketsOf = (asset: string): MarketId[] => [`${asset}-USDC`, `${asset}-PERP`];

let paid: { readonly by: ClosesBy; readonly price: Price } | null = null;
/** The same function for as long as its candles are the same ones: months of rows are made with it, and new quotes come every second. */
function samePrice(by: ClosesBy): Price {
  const isSame = (was: ClosesBy) =>
    was.size === by.size &&
    [...by].every(([asset, all]) => all.length === was.get(asset)?.length && all.every((one, k) => one === was.get(asset)?.[k]));
  if (!paid || !isSame(paid.by)) paid = { by, price: priceOf(by) };
  return paid.price;
}
/** What a coin was worth on the day it moved: the one answer for every list of moves. */
export const paidAt = (get: Get, moved: readonly Moved[]) => {
  const coins = new Set(moved.flatMap((one) => [...one.legs, ...(one.fee ? [one.fee] : [])]).map((one) => one.asset));
  return pricesAt(
    get,
    [...coins].filter((one) => !isDollar(one)),
    STEPS.ALL,
    false,
    samePrice,
  );
};

/** For more markets than this the candles that everybody shares have to do: each of them is a read of the exchange. */
const MOST_OWN = 8;
/** Our service keeps the days of every market this far back. */
const SHARED_DAYS = 90 * 86_400_000;
/** The prices of every market that this person held in the range. `waiting`: some are still being read. */
function pricesOf(get: Get, range: Range, open: readonly Open[], moved: readonly Moved[], now: Time) {
  const from = now - LONG[range] - HOLE[range];
  const first = new Map<MarketId, Time>();
  const markets = new Set(open.map((one) => one.market));
  for (const { at, traded } of moved) {
    if (!traded) continue;
    first.set(traded.market, Math.min(at, first.get(traded.market) ?? at));
    if (at > from) markets.add(traded.market);
  }
  const step = STEPS[range];
  const alone = [...markets].filter((one) => step[1] < STEPS.ALL[1] || (first.get(one) ?? now) < now - SHARED_DAYS).slice(0, MOST_OWN);
  const comes = (one: Answer<unknown>) => !has(one) && one.missing === 'loading';
  let waiting = comes(get(everySlice)) || comes(get(everyDay));
  const by = new Map(
    [...markets].map((market) => {
      const own = alone.includes(market) ? ownCloses(get, market, step) : null;
      if (own && comes(own)) waiting = true;
      return [market, [...(own && has(own) ? [own.value] : []), ...sharedCloses(get, market)]] as const;
    }),
  );
  return { waiting, closes: (market: MarketId) => by.get(market) ?? [] };
}
/** When they last looked, and at what prices: what they made since then is counted from that very moment. */
function seenBy(get: Get): BetweenIn['seen'] {
  const one = get(lastVisit);
  if (one.is !== 'known' || !one.value || one.value.user !== get(userId)) return null;
  const { at, prices } = one.value.seen;
  return { at, price: (market) => dec(prices[market]) };
}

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

const positive = (one: Scaled) => (one < ZERO ? -one : one);
const SPENDING_AS_NOW = 'Spending counts here as it is now: what was in it before isn’t recorded.';
const WITHOUT_SPENDING = 'Spending isn’t in here: what was in it before isn’t recorded.';
/** Where the wallet can't be followed back, and what to say about it. */
function reaches(get: Get, lists: Listed, now: Time): PastIn['known'] {
  const seen = answer(get(have));
  if (!has(seen)) return [];
  const known: { from: Time; words: string }[] = [];
  const lies = (where: Leg['where']) =>
    seen.value.holdings.filter((one) => one.where === where && !one.onItsWay && positive(dec(one.value) ?? ZERO) > dec('1')!);
  for (const one of lists.passages) {
    const words = `What moved in your wallet on ${one.network} before then isn’t listed.`;
    if (one.from !== null) {
      if (one.from > 0 && lies('wallet').length > 0) known.push({ from: one.from, words });
      // only some coins are looked for there: the past of another one isn't known
      const other = one.coins && lies('wallet').find((coin) => !isDollar(coin.asset) && !one.coins!.includes(coin.asset));
      if (other) known.push({ from: now, words: `What moved of ${other.asset} in your wallet isn’t listed.` });
    } else if (holdsOn(get, one.chainId)) known.push({ from: now, words });
  }
  // The last time money went between the wallet and any other place, the silent network may have been the one: a deposit out of it would
  // read as money from outside. Since then nothing did, so since then the rest is known.
  const passed = lists.moved.filter((one) => /^(in|out|own|swap)$/.test(one.kind)).map((one) => one.at);
  if (passed.length > 0) for (const one of emptyOf(get, lists)) known.push({ from: Math.max(...passed), words: `${one.words}.` });
  return known;
}
/** The partner says what lies in Spending now and not what lay there before. */
const spent = (get: Get, holdings: readonly Holding[]): boolean =>
  spending(get) !== null &&
  holdings.some((one) => one.where === 'spending' && !one.onItsWay && positive(dec(one.value) ?? ZERO) > dec('1')!);

export const pastFor = perKey((key) => {
  const [range, of] = key.split(' ') as [Range, Of];
  return live<Past>(account.whose, (get): Answer<Past> => {
    const [lists, seen, now, held] = [get(listed), answer(get(have)), account.summary(get), account.heldPositions(get)];
    const written = RECORDS[range].map((one) => account.historyOf(get, one));
    const all = account.historyOf(get, 'all');
    const parts: readonly Answer<unknown>[] = [lists, seen, now, held, all, ...written];
    for (const one of parts) if (!has(one)) return one;
    if (!has(lists) || !has(seen) || !has(now) || !has(held) || !has(all)) return LOADING;
    // A statement lists what came in and went, so it needs every list. A line needs only those of the places where something lies.
    const empty = of === 'everything' ? emptyOf(get, lists.value) : [];
    const gap = lists.value.gaps.find((one) => (of !== 'trading' || one.of === 'trading') && !empty.includes(one));
    if (gap) return { missing: 'unread', why: `${gap.words}.` };
    if (!all.value.pnl.known) return { missing: 'unread', why: 'The exchange doesn’t say what trading made.' };
    const { everything, holdings } = seen.value;
    // what may leave a place is another question than what lies there
    const unread = seen.value.gaps
      .filter((one) => one.where !== null && one.amount === null && !one.id.startsWith('leaves-'))
      .map((one) => `${one.words}, so it isn’t counted here.`);
    const equity = dec(account.worthNow(now.value));
    if (equity === null || (of !== 'trading' && everything === null))
      return { missing: 'unread', why: 'What you have now isn’t known, so what changed it isn’t either.' };

    // ---- everything the lists tell has to explain the dollars that lie there now
    const { moved } = lists.value;
    const here = holdings.filter((one) => one.where === 'trading' && !one.onItsWay);
    const dollars = sumOf(here.filter((one) => isDollar(one.asset)).map((one) => dec(one.amount) ?? ZERO));
    const open = sumOf(held.value.map((one) => positive(times(dec(one.size) ?? ZERO, dec(one.markPrice) ?? ZERO))));
    const pnl = all.value.pnl.value;
    const [first, last] = [dec(pnl[0]?.value) ?? ZERO, dec(pnl.at(-1)?.value) ?? ZERO];
    const began = all.value.accountValue.known ? all.value.accountValue.value[0] : undefined;
    const drift =
      // the record counts from nothing, also where its first point already holds the first trade
      driftOf(dollars, { at: -Infinity, worth: ZERO, made: last }, moved, open) ??
      // an account that didn't start empty, such as one with play money: from what the exchange recorded first
      (began ? driftOf(dollars, { at: Date.parse(began.at), worth: dec(began.value) ?? ZERO, made: sub(last, first) }, moved, open) : null);

    const time = Date.now();
    const silent = of !== 'trading' && spent(get, holdings);
    const without = silent && of === 'recorded';
    const only: Pick<PastIn, 'only'> = of === 'trading' ? { only: ['trading'] } : without ? { only: ['trading', 'wallet'] } : {};
    const counted = moved.map((one) => (of === 'trading' ? { ...one, legs: one.legs.filter((leg) => isDollar(leg.asset)) } : one));
    const lying = without ? holdings.filter((one) => one.where !== 'spending') : holdings;
    const aside = without ? sumOf(holdings.map((one) => (one.where === 'spending' ? (dec(one.value) ?? ZERO) : ZERO))) : ZERO;
    const counts: Leg[] =
      of === 'trading'
        ? [{ where: 'trading', asset: now.value.asset, amount: equity }]
        : lying.flatMap((one) => (one.value === null ? [] : [{ where: one.where, asset: one.asset, amount: dec(one.amount) ?? ZERO }]));
    const coins = new Set([...counts, ...counted.flatMap((one) => [...one.legs, ...(one.fee ? [one.fee] : [])])].map((one) => one.asset));
    const price = pricesAt(
      get,
      [...coins].filter((one) => !isDollar(one)),
      STEPS[range],
      true,
    );
    const paid = paidAt(get, moved);
    if (price === 'loading' || paid === 'loading') return LOADING;
    const known = written.flatMap((one) => (has(one) && one.value.pnl.known ? [one.value.pnl.value] : []));
    const trades = held.value.map((one): Open => ({
      market: one.symbol,
      size: (one.side === 'short' ? -1n : 1n) * positive(dec(one.size) ?? ZERO),
      mark: dec(one.markPrice),
    }));
    const { closes, waiting } = pricesOf(get, range, trades, moved, time);
    const visit = seenBy(get);
    const records = madeOf(known);
    const past = pastOf({
      now: time,
      has: counts,
      worth: of === 'trading' ? equity : sub(dec(everything)!, aside),
      made:
        drift === null
          ? records
          : between({ now: time, made: records, drift, open: trades, moved, closes, every: STEPS[range][1], seen: visit }),
      moved: counted,
      drift,
      known: of === 'trading' ? [] : reaches(get, lists.value, time),
      price: (asset, at) =>
        (at === visit?.at ? marketsOf(asset).reduce<Scaled | null>((found, one) => found ?? visit.price(one), null) : null) ??
        price(asset, at),
      paid,
      // a place that nobody can read isn't in the total, and so not in its change either
      notes: [
        ...(of === 'trading' ? [] : [...unread, ...empty.map((one) => `${one.words}, so it isn’t counted here.`)]),
        ...(silent ? [without ? WITHOUT_SPENDING : SPENDING_AS_NOW] : []),
        ...(moved.some((one) => one.kind === 'apart') ? ['Money in a sub-account or a vault isn’t counted here.'] : []),
      ],
      ...only,
    });
    if ('why' in past) return { missing: 'unread', why: past.why };
    const late = parts.some((one) => has(one) && one.late);
    return { value: waiting ? { ...past, waiting } : past, at: Math.min(lists.at, seen.at, now.at, all.at), ...(late ? { late } : {}) };
  });
});
const partOf = <T>(work: (past: Past, range: Range) => T) =>
  perKey((key) =>
    live<T>(account.whose, (get) => {
      const now = answer(get(pastFor(key)));
      return has(now) ? { ...now, value: work(now.value, key.split(' ')[0] as Range) } : now;
    }),
  );

const points = partOf((past, range): readonly Point[] =>
  holed(
    within(past, range).map((one) => ({ t: one.t, v: Number(str(one.worth)) })),
    HOLE[range],
  ),
);
const changes = perKey((key) =>
  live<Change>(account.whose, (get): Answer<Change> => {
    const now = answer(get(pastFor(key)));
    if (!has(now)) return now;
    const range = key.split(' ')[0] as Range;
    const why = unread(now.value, range);
    // prices that are still on their way aren't missing
    if (why !== null) return now.value.waiting ? LOADING : { missing: 'unread', why };
    const rows = within(now.value, range);
    return { ...now, value: changeOf(rows[0]!, rows.at(-1)!, now.value.note) };
  }),
);

/** Whether the exchange counts spot and futures dollars as one: then its own record of the account holds only a part of it. */
const joined = derive((get) => {
  const now = account.summary(get);
  return has(now) ? now.value.whole !== undefined : null;
});
const recorded = perKey((range): Live<readonly Point[]> => {
  const [own, whole] = [account.worth(range as Range), points(`${range} trading`)];
  return derive((get) => (get(joined) === null ? { is: 'loading' } : get(get(joined) ? whole : own)));
});
export const worth = (range: Range, of: Of = 'trading'): Live<readonly Point[]> =>
  of === 'everything' ? points(`${range} everything`) : recorded(range);
export const change = (range: Range, of: Of = 'trading'): Live<Change> => changes(`${range} ${of}`);

/** From the start of the range until the moment nearest to `until`. Null where nothing is known of that time. */
export function changeUntil(range: Range, until: Time, of: Of = 'trading'): Change | null {
  const now = pastFor(`${range} ${of}`).read();
  if ((now.is !== 'known' && now.is !== 'old') || unread(now.value, range) !== null) return null;
  const rows = within(now.value, range);
  const end = rows.reduce((a, b) => (Math.abs(b.t - until) <= Math.abs(a.t - until) ? b : a));
  return Math.abs(end.t - until) > HOLE[range] / 2 ? null : changeOf(rows[0]!, end, now.value.note);
}
