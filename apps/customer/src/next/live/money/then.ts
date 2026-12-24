/** What everything was worth and what changed it, for the screens: `worth`, `change` and `changeUntil`. */
import type { MarketId, Candle, Change, Known, Live, Point, Range, Step, Time } from '../../plug';
import { dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import * as account from '../account';
import { candles, quotes } from '../market';
import { derive, has, live, LOADING, perKey, type Answer, type Get } from '../store';
import { have } from './index';
import { listed, type Listed } from './lists';
import type { Leg, Moved } from './moved';
import { changeOf, driftOf, isDollar, madeOf, pastOf, within, type Past, type PastIn } from './past';
import { spending, wallet } from './reads';

export type Of = 'trading' | 'everything';

const RECORDS = {
  '1D': ['day'],
  '1W': ['week', 'day'],
  '1M': ['month', 'week', 'day'],
  '3M': ['all', 'month'],
  '1Y': ['all', 'month'],
  ALL: ['all', 'month'],
} as const;
/** A candle for each stretch of the range, as fine as what is read reaches back. */
const STEPS: Record<Range, readonly [Step, number]> = {
  '1D': ['15m', 900_000],
  '1W': ['1h', 3_600_000],
  '1M': ['4h', 14_400_000],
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

/** What a candle says the price was: on the way from its first to its last, as the screens draw it. Null: it lies before all of them. */
export function priceIn(rows: readonly Candle[], ms: number, at: Time): Scaled | null {
  const [first, last] = [rows[0], rows.at(-1)];
  if (!first || !last || at < first.t) return null;
  let [lo, hi] = [0, rows.length - 1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid]!.t <= at) lo = mid;
    else hi = mid - 1;
  }
  const one = rows[lo]!;
  const part = Math.min(1, (at - one.t) / ms);
  return dec((one.o + (one.c - one.o) * part).toFixed(12));
}
/** The price of a coin at any moment that `step` reaches back to. A coin whose candles are still being read says `loading`. */
export function pricesAt(
  get: Get,
  coins: Iterable<string>,
  [step, ms]: readonly [Step, number],
): ((asset: string, at: Time) => Scaled | null) | 'loading' {
  const asks = [...coins];
  const priced = get(quotes);
  // which coins have a market comes with the quotes: before them no price is known, and none is missing yet
  if (asks.length > 0 && priced.is === 'loading') return 'loading';
  const known = 'value' in priced ? priced.value : {};
  const rows = new Map<string, readonly Candle[]>();
  for (const asset of asks) {
    const market: MarketId | undefined = [`${asset}-USDC`, `${asset}-PERP`].find((id) => known[id]);
    if (!market) continue;
    const now = get(candles(market, step));
    if (now.is === 'loading') return 'loading';
    if (now.is !== 'unknown') rows.set(asset, now.value);
  }
  return (asset, at) => priceIn(rows.get(asset) ?? [], ms, at);
}

/** What a coin was worth on the day it moved: the one answer for every list of moves. */
export const paidAt = (get: Get, moved: readonly Moved[]) => {
  const coins = new Set(moved.flatMap((one) => [...one.legs, ...(one.fee ? [one.fee] : [])]).map((one) => one.asset));
  return pricesAt(
    get,
    [...coins].filter((one) => !isDollar(one)),
    STEPS.ALL,
  );
};

/** Whether any coin lies on that network now. What can't be read isn't in the total either. */
export const holdsOn = (get: Get, chainId: number): boolean => {
  const net = wallet(get).find((one) => one.chainId === chainId);
  return !!net && has(net.coins) && net.coins.value.some((one) => one.sure && (dec(one.amount) ?? ZERO) !== ZERO);
};

const positive = (one: Scaled) => (one < ZERO ? -one : one);
/** Where the wallet and Spending can't be followed back, and what to say about it. */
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
  if (spending(get) !== null && lies('spending').length > 0)
    known.push({ from: now, words: 'What was in Spending before now isn’t recorded.' });
  return known;
}

export const pastFor = perKey((key) => {
  const [range, of] = key.split(' ') as [Range, Of];
  return live<Past>(account.whose, (get): Answer<Past> => {
    const [lists, seen, now, held] = [get(listed), answer(get(have)), account.summary(get), account.heldPositions(get)];
    const records = RECORDS[range].map((one) => account.historyOf(get, one));
    const all = account.historyOf(get, 'all');
    const parts: readonly Answer<unknown>[] = [lists, seen, now, held, all, ...records];
    for (const one of parts) if (!has(one)) return one;
    if (!has(lists) || !has(seen) || !has(now) || !has(held) || !has(all)) return LOADING;
    const gap = lists.value.gaps.find((one) => of === 'everything' || one.of === 'trading');
    if (gap) return { missing: 'unread', why: `${gap.words}.` };
    if (!all.value.pnl.known) return { missing: 'unread', why: 'The exchange doesn’t say what trading made.' };
    const { everything, holdings } = seen.value;
    // what may leave a place is another question than what lies there
    const unread = seen.value.gaps
      .filter((one) => one.where !== null && one.amount === null && !one.id.startsWith('leaves-'))
      .map((one) => `${one.words}, so it isn’t counted here.`);
    const equity = dec(account.worthNow(now.value));
    if (equity === null || (of === 'everything' && everything === null))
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
    const only = of === 'trading' ? ({ only: 'trading' } as const) : {};
    const counted = moved.map((one) => (of === 'trading' ? { ...one, legs: one.legs.filter((leg) => isDollar(leg.asset)) } : one));
    const counts: Leg[] =
      of === 'trading'
        ? [{ where: 'trading', asset: now.value.asset, amount: equity }]
        : holdings.flatMap((one) => (one.value === null ? [] : [{ where: one.where, asset: one.asset, amount: dec(one.amount) ?? ZERO }]));
    const coins = new Set([...counts, ...counted.flatMap((one) => [...one.legs, ...(one.fee ? [one.fee] : [])])].map((one) => one.asset));
    const price = pricesAt(
      get,
      [...coins].filter((one) => !isDollar(one)),
      STEPS[range],
    );
    const paid = paidAt(get, moved);
    if (price === 'loading' || paid === 'loading') return LOADING;
    const known = records.flatMap((one) => (has(one) && one.value.pnl.known ? [one.value.pnl.value] : []));
    const past = pastOf({
      now: time,
      has: counts,
      worth: of === 'trading' ? equity : dec(everything)!,
      made: madeOf(known),
      moved: counted,
      drift,
      known: of === 'trading' ? [] : reaches(get, lists.value, time),
      price,
      paid,
      // a place that nobody can read isn't in the total, and so not in its change either
      notes: [
        ...(of === 'everything' ? unread : []),
        ...(moved.some((one) => one.kind === 'apart') ? ['Money in a sub-account or a vault isn’t counted here.'] : []),
      ],
      ...only,
    });
    if ('why' in past) return { missing: 'unread', why: past.why };
    const late = parts.some((one) => has(one) && one.late);
    return { value: past, at: Math.min(lists.at, seen.at, now.at, all.at), ...(late ? { late } : {}) };
  });
});
const partOf = <T>(work: (past: Past, range: Range) => T) =>
  perKey((key) =>
    live<T>(account.whose, (get) => {
      const now = answer(get(pastFor(key)));
      return has(now) ? { ...now, value: work(now.value, key.split(' ')[0] as Range) } : now;
    }),
  );

const points = partOf((past, range): readonly Point[] => within(past, range).map((one) => ({ t: one.t, v: Number(str(one.worth)) })));
const changes = partOf((past, range): Change => {
  const rows = within(past, range);
  return changeOf(rows[0]!, rows.at(-1)!, past.note);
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
export const worth = (range: Range, of: Of = 'trading'): Live<readonly Point[]> =>
  of === 'everything' ? points(`${range} everything`) : recorded(range);
export const change = (range: Range, of: Of = 'trading'): Live<Change> => changes(`${range} ${of}`);

/** From the start of the range until the recorded moment nearest to `until`. */
export function changeUntil(range: Range, until: Time, of: Of = 'trading'): Change | null {
  const now = pastFor(`${range} ${of}`).read();
  if (now.is !== 'known' && now.is !== 'old') return null;
  const rows = within(now.value, range);
  const end = rows.reduce((a, b) => (Math.abs(b.t - until) <= Math.abs(a.t - until) ? b : a));
  return changeOf(rows[0]!, end, now.value.note);
}
