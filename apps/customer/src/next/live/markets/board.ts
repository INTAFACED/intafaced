/** The whole market at once: what moved, against what is usual, and which things move alike. It only reads, and it adds no money. */
import type { DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import { add, compare, dec, ratio, roundScaled, SCALE, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import { chartValue } from '../../../shared/chart-value';
import type { Candle, Dec, Market, MarketId, Quote, Time } from '../../plug';
import type { Asset, Back, Board, Facts, Figures, GroupDay, Paths, Usual } from '../../plug/markets';
import { counted, type Prices } from './moved';
import { closeNear, DAY, daysOf, HOUR, pastOf, type Days, type Pasts } from './pasts';

type Quotes = Readonly<Record<MarketId, Quote>>;
const BTC = 'BTC';
/** Fewer days than this say nothing about a usual one. */
const ENOUGH_DAYS = 20;
const ALIKE_DAYS = 30;
const RANGE_DAYS = 30;

const abs = (x: Scaled): Scaled => (x < ZERO ? -x : x);
const text = (x: Scaled | null, places = 5): Dec | null => (x === null ? null : str(roundScaled(x, places)));
/** How far `to` lies from `from`, as a share. */
const move = (to: Scaled | null, from: Scaled | null): Scaled | null => (to === null || !from ? null : ratio(sub(to, from), from));
const known = <T>(list: readonly (T | null)[]): T[] => list.filter((one): one is T => one !== null);
/** Half of them lie below it. */
function middle(list: readonly Scaled[]): Scaled | null {
  const s = [...list].sort(compare);
  const k = s.length >> 1;
  const [low, high] = [s[s.length % 2 ? k : k - 1], s[k]];
  return low === undefined || high === undefined ? null : (low + high) / 2n;
}

/** How alike two markets' days are: 1 is the same way every day. Only days that both have. It is a statistic, no amount. */
const alike = new WeakMap<Days, WeakMap<Days, number | null>>();
function like(a: Days, b: Days): number | null {
  const kept = alike.get(a) ?? new WeakMap<Days, number | null>();
  alike.set(a, kept);
  const was = kept.get(b);
  if (was !== undefined) return was;
  const shift = Math.round((a.from - b.from) / DAY);
  const pairs = a.moves.flatMap((x, i) => {
    const y = b.moves[i + shift] ?? null;
    return x === null || y === null ? [] : [[Number(x) / Number(SCALE), Number(y) / Number(SCALE)] as const];
  });
  let is: number | null = null;
  if (pairs.length >= ALIKE_DAYS) {
    const mean = (side: 0 | 1) => pairs.reduce((sum, one) => sum + one[side], 0) / pairs.length;
    const [mx, my] = [mean(0), mean(1)];
    let [xy, xx, yy] = [0, 0, 0];
    for (const [x, y] of pairs) {
      xy += (x - mx) * (y - my);
      xx += (x - mx) ** 2;
      yy += (y - my) ** 2;
    }
    is = xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : null;
  }
  kept.set(b, is);
  return is;
}

const usuals = new WeakMap<Days, Scaled | null>();
/** Half of its last ninety days moved less than this, up or down. */
function usualOf(days: Days): Scaled | null {
  let usual = usuals.get(days);
  if (usual === undefined) {
    const moves = known(days.moves.slice(-90)).map(abs);
    usuals.set(days, (usual = moves.length >= ENOUGH_DAYS ? middle(moves) : null));
  }
  return usual;
}

/** The lowest and the highest close of the last thirty days, the price of now among them. */
function rangeOf(days: Days, mark: Scaled, now: Time): Figures['range'] {
  const from = Math.max(0, Math.round((now - RANGE_DAYS * DAY - days.from) / DAY));
  const closes = known(days.closes.slice(from));
  if (closes.length <= 5) return null;
  const all = [...closes, mark].sort(compare);
  return { low: str(all[0] ?? mark), high: str(all.at(-1) ?? mark) };
}

/** The highest it ever was here: on the days that are over, in the hours since, or right now. */
function topOf(days: Days, hours: DayLine | null, mark: Scaled, now: Time): Figures['top'] {
  let top = days.top;
  if (!top) return null;
  hours?.high.forEach((high, i) => {
    const price = dec(high);
    if (top && price !== null && price > top.price) top = { at: Date.parse(hours.openAt[i] ?? ''), price };
  });
  if (mark > top.price) top = { at: Math.floor(now / HOUR) * HOUR, price: mark };
  return { at: top.at, price: str(top.price), below: text(move(mark, top.price)) ?? '0' };
}

/** What a long of 1,000 dollars pays in a day at the rate of now. */
function carryOf(funding: Quote['funding']): Dec | null {
  const [rate, every] = [dec(funding?.rate), dec(funding ? String(funding.everyHours) : null)];
  if (rate === null || !every) return null;
  return text(ratio(times(rate, 24_000n * SCALE), every), 4);
}

export function boardOf(
  assets: readonly Asset[],
  quotes: Quotes,
  { market, pasts, now, prices }: { market: (id: MarketId) => Market | undefined; pasts: Pasts; now: Time; prices: Prices },
): Board {
  const rows: Record<string, Figures> = {};
  const lineOf = (asset: Asset | undefined): Days | null => {
    const one = asset ? pastOf(pasts.days, asset) : null;
    return one && daysOf(one);
  };
  const btc = lineOf(assets.find((one) => one.symbol === BTC));
  const groups = new Map<GroupDay['group'], { count: number; days: Scaled[]; volume: Scaled }>();
  for (const asset of assets) {
    const quote = quotes[asset.main];
    const mark = dec(quote?.mark);
    if (!quote || mark === null) continue;
    const days = lineOf(asset);
    const day = dec(quote.change24h);
    const usual = days && usualOf(days);
    const since = (back: number) => (days ? text(move(mark, closeNear(days, now - back * DAY))) : null);
    const counts = counted(quote, prices);
    const alikeBtc = days && btc ? like(days, btc) : null;
    rows[asset.id] = {
      day: quote.change24h,
      week: days?.weekAgo ? text(move(mark, days.weekAgo)) : since(7),
      month: since(30),
      quarter: since(90),
      usual: text(usual),
      times: usual && day !== null ? text(ratio(abs(day), usual), 2) : null,
      volume: quote.volume24h,
      interest: quote.openInterest,
      carry: carryOf(quote.funding),
      like: alikeBtc === null ? null : alikeBtc.toFixed(3),
      listed: days?.since ?? null,
      top: days ? topOf(days, pastOf(pasts.hours, asset), mark, now) : null,
      range: days ? rangeOf(days, mark, now) : null,
      leverage: market(asset.main)?.maxLeverage ?? null,
      counts: counts !== null,
    };
    for (const name of ['all', asset.group] as const) {
      const group = groups.get(name) ?? { count: 0, days: [], volume: ZERO };
      groups.set(name, group);
      group.count += 1;
      group.volume = add(group.volume, dec(quote.volume24h) ?? ZERO);
      if (counts) group.days.push(counts.change);
    }
  }
  return {
    rows,
    groups: [...groups].map(([group, one]) => ({
      group,
      count: one.count,
      rose: one.days.filter((x) => x > ZERO).length,
      fell: one.days.filter((x) => x < ZERO).length,
      middle: text(middle(one.days)),
      volume: str(roundScaled(one.volume, 0)),
    })),
  };
}

// ---------------------------------------------------------------- the small lines

const SPAN: Record<Back, number> = { '1D': DAY, '1W': 7 * DAY, '1M': 30 * DAY, '3M': 90 * DAY };
type Point = Paths[string][number];

/** The prices in between that somebody wrote down: when, and what it cost. */
function pointsOf(asset: Asset, back: Back, pasts: Pasts): { first: Scaled | null; at: readonly (readonly [Time, number])[] } {
  if (back === '1D') {
    const line = pastOf(pasts.hours, asset);
    const read = Date.parse(line?.readAt ?? '');
    // the hour that was running when it was read ends there
    const at = line?.close.map((close, i) => [Math.min(Date.parse(line.openAt[i] ?? '') + HOUR, read), Number(close)] as const) ?? [];
    return { first: null, at };
  }
  const one = pastOf(pasts.days, asset);
  const days = one && daysOf(one);
  if (!one || !days) return { first: null, at: [] };
  const at = one.close.flatMap((close, i) => (close === null ? [] : [[days.from + (i + 1) * DAY, Number(close)] as const]));
  return { first: back === '1W' ? days.weekAgo : null, at };
}

/** For drawing only. An asset whose price at the start isn't known has no line. */
export function pathsOf(assets: readonly Asset[], quotes: Quotes, back: Back, { pasts, now }: { pasts: Pasts; now: Time }): Paths {
  const span = SPAN[back];
  const from = now - span;
  const step = back === '1D' ? HOUR : DAY;
  const out: Record<string, readonly Point[]> = {};
  for (const asset of assets) {
    const quote = quotes[asset.main];
    const mark = quote ? chartValue(quote.mark) : 0;
    if (!quote || !(mark > 0)) continue;
    const { first: exact, at } = pointsOf(asset, back, pasts);
    const near = at.reduce<readonly [Time, number] | null>(
      (best, one) => (Math.abs(one[0] - from) <= step / 2 && (!best || Math.abs(one[0] - from) < Math.abs(best[0] - from)) ? one : best),
      null,
    );
    // the start of a day is the one the exchange counts its own change from
    const day = back === '1D' && quote.change24h !== null ? mark / (1 + Number(quote.change24h)) : null;
    const first = day ?? (exact === null ? (near?.[1] ?? null) : Number(str(exact)));
    if (!first || !Number.isFinite(first)) continue;
    const points: Point[] = [{ t: 0, v: 0 }];
    let last = from;
    const put = (when: Time, price: number) => {
      // more than an hour and a half that nobody wrote down is a gap and no move
      points.push({ t: (when - from) / span, v: price / first - 1, ...(when - last > 1.6 * step ? { gap: true as const } : {}) });
      last = when;
    };
    for (const [when, price] of at) if (when > from + step * 0.4 && when > last && when < now - step * 0.2) put(when, price);
    put(now, mark);
    out[asset.id] = points;
  }
  return out;
}

// ---------------------------------------------------------------- one asset

const STRETCHES = [1, 7, 30] as const;

/** `candles`: its own days, for a market whose days our service doesn't keep. */
export function factsOf(
  asset: Asset,
  assets: readonly Asset[],
  quotes: Quotes,
  { pasts, now, candles, prices }: { pasts: Pasts; now: Time; candles: readonly Candle[]; prices: Prices },
): Facts {
  const one = pastOf(pasts.days, asset);
  const own = one && daysOf(one);
  const kept = one?.close.map((close, i) => ({ t: Date.parse(one.firstDay) + i * DAY, c: close === null ? null : Number(close) }));
  const days = kept ?? candles.filter((c) => c.t + DAY <= now);
  const closes = new Map(days.map((day) => [Math.round(day.t / DAY), day.c]));
  const stretches = (length: number) =>
    days.flatMap(({ t, c }) => {
      const before = closes.get(Math.round(t / DAY) - length);
      return c !== null && before ? [{ at: t, change: c / before - 1 }] : [];
    });
  const usual = STRETCHES.flatMap((length): Usual[] => {
    const all = stretches(length)
      .map((x) => x.change)
      .sort((x, y) => x - y);
    const at = (share: number) => (all[Math.round(share * (all.length - 1))] ?? 0).toFixed(5);
    return all.length < ENOUGH_DAYS ? [] : [{ days: length, count: all.length, low: at(0.1), high: at(0.9) }];
  });
  const single = stretches(1).sort((x, y) => y.change - x.change);
  const said = (x: (typeof single)[number] | undefined) => (x ? { at: x.at, change: x.change.toFixed(5) } : null);
  const others = own
    ? assets
        .flatMap((other) => {
          const past = other.id !== asset.id && counted(quotes[other.main], prices) ? pastOf(pasts.days, other) : null;
          const is = past ? like(own, daysOf(past)) : null;
          return is === null ? [] : [{ asset: other, is }];
        })
        .sort((x, y) => y.is - x.is)
    : [];
  const told = (x: (typeof others)[number]) => ({ asset: x.asset, like: x.is.toFixed(2) });
  return {
    usual,
    best: said(single[0]),
    worst: said(single.at(-1)),
    alike: others.slice(0, 24).map(told),
    against: others
      .slice(-24)
      .reverse()
      .filter((x) => x.is < 0.3)
      .map(told),
  };
}
