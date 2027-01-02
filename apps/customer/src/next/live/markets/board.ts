/** The whole market at once: what moved, against what is usual, and which things move alike. It only reads, and it adds no money. */
import type { DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import { add, compare, dec, ratio, roundScaled, SCALE, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import { chartValue } from '../../../shared/chart-value';
import { dayOf } from '../../base/day';
import { neg } from '../../base/dec';
import type { FarthestDays } from '../../base/worst-day';
import type { Candle, Dec, Market, MarketId, Quote, Time } from '../../plug';
import type { Asset, Back, Board, Facts, Figures, GroupDay, PathPoint, Paths, Usual } from '../../plug/markets';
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
const alike = new WeakMap<Days['moves'], WeakMap<Days['moves'], number | null>>();
const SCALE_NUM = Number(SCALE);
function like(a: Days, b: Days): number | null {
  let kept = alike.get(a.moves);
  if (!kept) {
    kept = new WeakMap<Days['moves'], number | null>();
    alike.set(a.moves, kept);
  }
  const was = kept.get(b.moves);
  if (was !== undefined) return was;
  const shift = Math.round((a.from - b.from) / DAY);
  const aMoves = a.moves;
  const bMoves = b.moves;
  let count = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < aMoves.length; i += 1) {
    const x = aMoves[i];
    if (x === null || x === undefined) continue;
    const j = i + shift;
    if (j < 0 || j >= bMoves.length) continue;
    const y = bMoves[j];
    if (y === null || y === undefined) continue;
    sx += Number(x) / SCALE_NUM;
    sy += Number(y) / SCALE_NUM;
    count += 1;
  }
  let is: number | null = null;
  if (count >= ALIKE_DAYS) {
    const mx = sx / count;
    const my = sy / count;
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = 0; i < aMoves.length; i += 1) {
      const x = aMoves[i];
      if (x === null || x === undefined) continue;
      const j = i + shift;
      if (j < 0 || j >= bMoves.length) continue;
      const y = bMoves[j];
      if (y === null || y === undefined) continue;
      const dx = Number(x) / SCALE_NUM - mx;
      const dy = Number(y) / SCALE_NUM - my;
      xy += dx * dy;
      xx += dx * dx;
      yy += dy * dy;
    }
    is = xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : null;
  }
  kept.set(b.moves, is);
  return is;
}

const usuals = new WeakMap<Days['moves'], Scaled | null>();
/** Half of its last ninety days moved less than this, up or down. */
function usualOf(days: Days): Scaled | null {
  let usual = usuals.get(days.moves);
  if (usual === undefined) {
    const moves = known(days.moves.slice(-90)).map(abs);
    usuals.set(days.moves, (usual = moves.length >= ENOUGH_DAYS ? middle(moves) : null));
  }
  return usual;
}

const ranges = new WeakMap<Days['closes'], { readonly from: number; readonly low: Scaled; readonly high: Scaled } | null>();
/** The lowest and the highest close of the last thirty days, the price of now among them. */
function rangeOf(days: Days, mark: Scaled, now: Time): Figures['range'] {
  const from = Math.max(0, Math.round((now - RANGE_DAYS * DAY - days.from) / DAY));
  let span = ranges.get(days.closes);
  if (span === undefined || (span !== null && span.from !== from)) {
    const closes = known(days.closes.slice(from));
    if (closes.length <= 5) {
      span = null;
    } else {
      let low = closes[0]!;
      let high = closes[0]!;
      for (let i = 1; i < closes.length; i += 1) {
        const c = closes[i]!;
        if (c < low) low = c;
        if (c > high) high = c;
      }
      span = { from, low, high };
    }
    ranges.set(days.closes, span);
  }
  if (span === null) return null;
  const low = mark < span.low ? mark : span.low;
  const high = mark > span.high ? mark : span.high;
  return { low: str(low), high: str(high) };
}

const lineTops = new WeakMap<DayLine, { readonly at: Time; readonly price: Scaled } | null>();
function topOfLine(line: DayLine): { readonly at: Time; readonly price: Scaled } | null {
  let kept = lineTops.get(line);
  if (kept !== undefined) return kept;
  kept = null;
  for (let i = 0; i < line.high.length; i += 1) {
    const price = dec(line.high[i]);
    if (price !== null && (!kept || price > kept.price)) kept = { at: Date.parse(line.openAt[i] ?? ''), price };
  }
  lineTops.set(line, kept);
  return kept;
}

/** The highest it ever was here: on the days that are over, in the last day, or right now. */
function topOf(days: Days, line: DayLine | null, mark: Scaled, now: Time): Figures['top'] {
  let top = days.top;
  if (!top) return null;
  const intr = line ? topOfLine(line) : null;
  if (intr && intr.price > top.price) top = intr;
  if (mark > top.price) top = { at: Math.floor(now / HOUR) * HOUR, price: mark };
  return { at: top.at, price: str(top.price), below: text(move(mark, top.price)) ?? '0' };
}

/** What a long of 1,000 dollars pays in a day at the rate of now. */
function carryOf(funding: Quote['funding']): Dec | null {
  const [rate, every] = [dec(funding?.rate), dec(funding ? String(funding.everyHours) : null)];
  if (rate === null || !every) return null;
  return text(ratio(times(rate, 24_000n * SCALE), every), 4);
}

type CachedBoardRow = {
  readonly quote: Quote;
  readonly funding: Quote['funding'];
  readonly days: Days | null;
  readonly slice: DayLine | null;
  readonly btc: Days | null;
  readonly leverage: number | null;
  readonly prices: Prices;
  readonly hourBucket: number;
  readonly shownMove: Dec | null;
  readonly figures: Figures;
  readonly countsChange: Scaled | null;
  readonly volume24h: Scaled;
};
const cachedBoardRows = new WeakMap<Asset, CachedBoardRow>();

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
  const hourBucket = Math.floor(now / HOUR);
  const groups = new Map<GroupDay['group'], { count: number; days: Scaled[]; volume: Scaled }>();
  for (const asset of assets) {
    const quote = quotes[asset.main];
    if (!quote) continue;
    const days = lineOf(asset);
    const slice = days ? pastOf(pasts.slices, asset) : null;
    const funding = (asset.future && quotes[asset.future]?.funding) || null;
    const leverage = (asset.future && market(asset.future)?.maxLeverage) || null;
    const shownMove = dayOf(quote, now).move;
    const hit = cachedBoardRows.get(asset);
    let figures: Figures;
    let countsChange: Scaled | null;
    let volume24h: Scaled;
    if (
      hit &&
      hit.quote === quote &&
      hit.funding === funding &&
      hit.days === days &&
      hit.slice === slice &&
      hit.btc === btc &&
      hit.leverage === leverage &&
      hit.prices === prices &&
      hit.hourBucket === hourBucket &&
      hit.shownMove === shownMove
    ) {
      figures = hit.figures;
      countsChange = hit.countsChange;
      volume24h = hit.volume24h;
    } else {
      const mark = dec(quote.mark);
      if (mark === null) continue;
      // the same move that every screen shows beside it: a US share counts from New York's close
      const shown = dec(shownMove);
      const usual = days && usualOf(days);
      const since = (back: number) => (days ? text(move(mark, closeNear(days, now - back * DAY))) : null);
      const counts = counted(quote, prices);
      const alikeBtc = days && btc ? like(days, btc) : null;
      figures = {
        day: quote.change24h,
        ...(quote.sinceClose ? { sinceClose: quote.sinceClose } : {}),
        week: days?.weekAgo ? text(move(mark, days.weekAgo)) : since(7),
        month: since(30),
        quarter: since(90),
        usual: text(usual),
        times: usual && shown !== null ? text(ratio(abs(shown), usual), 2) : null,
        volume: quote.volume24h,
        interest: quote.openInterest,
        carry: carryOf(funding),
        like: alikeBtc === null ? null : alikeBtc.toFixed(3),
        listed: days?.since ?? null,
        top: days ? topOf(days, slice, mark, now) : null,
        range: days ? rangeOf(days, mark, now) : null,
        leverage,
        counts: counts !== null,
      };
      countsChange = counts ? counts.change : null;
      volume24h = dec(quote.volume24h) ?? ZERO;
      cachedBoardRows.set(asset, {
        quote,
        funding,
        days,
        slice,
        btc,
        leverage,
        prices,
        hourBucket,
        shownMove,
        figures,
        countsChange,
        volume24h,
      });
    }
    rows[asset.id] = figures;
    for (const name of ['all', asset.group] as const) {
      const group = groups.get(name) ?? { count: 0, days: [], volume: ZERO };
      groups.set(name, group);
      group.count += 1;
      group.volume = add(group.volume, volume24h);
      if (countsChange !== null) group.days.push(countsChange);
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

const MINUTE = 60_000;
const SPAN: Record<Back, number> = { '1D': DAY, '1W': 7 * DAY, '1M': 30 * DAY, '3M': 90 * DAY };
/** What was written down of the time that ended at `at`: its last price, and where it is known how far it went and how much was traded. */
type Slice = Required<Pick<PathPoint, 'at' | 'p'>> & Pick<PathPoint, 'h' | 'l' | 'n'>;

const cachedSlices = new WeakMap<DayLine, readonly Slice[]>();
function slicesOf(line: DayLine): readonly Slice[] {
  const hit = cachedSlices.get(line);
  if (hit) return hit;
  const read = Date.parse(line.readAt);
  const opened = line.openAt.map((at) => Date.parse(at));
  // a time in which nobody traded has no candle, so the closest two say how long one is
  const long = opened.reduce((least, at, i) => Math.min(least, (opened[i + 1] ?? Infinity) - at), HOUR);
  const out = opened.flatMap((at, i) => {
    const [close, high, low, volume] = [line.close[i], line.high[i], line.low[i], line.volume[i]];
    if (close === undefined || high === undefined || low === undefined || volume === undefined) return [];
    const p = chartValue(close);
    // the one that was running when it was read ends there
    const slices: Slice[] = [{ at: Math.min(at + long, read), p, h: chartValue(high), l: chartValue(low), n: chartValue(volume) }];
    // until the next one nobody traded, so the price stood still: that is known, and no gap
    for (let quiet = at + long; quiet < Math.min(opened[i + 1] ?? read, read); quiet += long)
      slices.push({ at: Math.min(quiet + long, read), p, h: p, l: p, n: 0 });
    return slices;
  });
  cachedSlices.set(line, out);
  return out;
}
const cachedCloses = new WeakMap<MarketDays, readonly Slice[]>();
const closesOf = (one: MarketDays, from: Time): readonly Slice[] => {
  const hit = cachedCloses.get(one);
  if (hit) return hit;
  const out = one.close.flatMap((close, i) => (close === null ? [] : [{ at: from + (i + 1) * DAY, p: chartValue(close) }]));
  cachedCloses.set(one, out);
  return out;
};

/** What a line was drawn from: the same minute and the same past give the same points, so only the price of now is new. */
interface Drawn {
  readonly past: DayLine | MarketDays | null;
  readonly from: Time;
  readonly first: number;
  readonly step: number;
  readonly body: readonly PathPoint[];
  whole: readonly PathPoint[];
}
export type Kept = Map<string, Drawn>;

const cachedStep = new WeakMap<DayLine, number>();
/** A line that was read before our service kept half hours is still by the hour. */
const stepOf = (line: DayLine): number => {
  let step = cachedStep.get(line);
  if (step === undefined) {
    step = line.openAt.some((at) => Date.parse(at) % HOUR !== 0) ? HOUR / 2 : HOUR;
    cachedStep.set(line, step);
  }
  return step;
};
/** More than one and a half times as long as it goes from one to the next is a gap and no move. */
const holeAfter = (last: Time, at: Time, step: number): true | undefined => (at - last > 1.6 * step ? true : undefined);
/** The way of one price from `first` until the last thing that was written down of it. */
function bodyOf(slices: readonly Slice[], first: number, [from, now]: readonly [Time, Time], step: number): PathPoint[] {
  const [early, late] = step < DAY ? [5 * MINUTE, 0] : [0.4 * DAY, 0.2 * DAY];
  const points: PathPoint[] = [{ t: 0, v: 0, at: from }];
  let last = from;
  for (const { at, p, h, l, n } of slices) {
    if (at <= from + early || at <= last || at >= now - late) continue;
    const gap = holeAfter(last, at, step);
    // the first one began before the line did, so what it touched may lie outside
    const whole = !gap && points.length > 1;
    points.push({
      t: (at - from) / (now - from),
      v: p / first - 1,
      at,
      p,
      ...(gap ? { gap } : {}),
      ...(whole && h !== undefined && l !== undefined ? { h, l } : {}),
      ...(whole && n !== undefined ? { n } : {}),
    });
    last = at;
  }
  return points;
}
/** For drawing only. An asset whose price at the start isn't known has no line. `kept`: what was drawn before, for the same `back`. */
export function pathsOf(
  assets: readonly Asset[],
  quotes: Quotes,
  back: Back,
  { pasts, now, kept = new Map() }: { pasts: Pasts; now: Time; kept?: Kept },
): Paths {
  const day = back === '1D';
  const minute = Math.floor(now / MINUTE) * MINUTE;
  const from = minute - SPAN[back];
  const out: Record<string, readonly PathPoint[]> = {};
  for (const asset of assets) {
    const quote = quotes[asset.main];
    const mark = quote ? chartValue(quote.mark) : 0;
    if (!quote || !(mark > 0)) continue;
    const line = day ? pastOf(pasts.slices, asset) : null;
    const days = day ? null : pastOf(pasts.days, asset);
    const past = line ?? days;
    let drawn = kept.get(asset.id);
    const fastFirst = day && quote.change24h !== null ? mark / (1 + Number(quote.change24h)) : null;
    if (
      drawn &&
      drawn.past === past &&
      drawn.from === from &&
      fastFirst !== null &&
      Number.isFinite(fastFirst) &&
      Math.abs(fastFirst / drawn.first - 1) <= 2e-6
    ) {
      const gap = holeAfter(drawn.body.at(-1)?.at ?? from, now, drawn.step);
      const was = drawn.whole.at(-1);
      if (was?.p !== mark || was.gap !== gap)
        drawn.whole = [...drawn.body, { t: 1, v: mark / drawn.first - 1, at: now, p: mark, ...(gap ? { gap } : {}) }];
      out[asset.id] = drawn.whole;
      continue;
    }
    const slices = line ? slicesOf(line) : days ? closesOf(days, daysOf(days).from) : [];
    const first = firstOf(slices, back, { quote, mark, from, weekAgo: days && daysOf(days).weekAgo });
    if (!first || !Number.isFinite(first)) continue;
    const step = !day ? DAY : line ? stepOf(line) : HOUR;
    // the price a day ago comes out of a rounded share: its last digit trembles, and that alone moves no line
    if (!drawn || drawn.past !== past || drawn.from !== from || Math.abs(first / drawn.first - 1) > 2e-6) {
      drawn = { past, from, first, step, body: bodyOf(slices, first, [from, minute], step), whole: [] };
      kept.set(asset.id, drawn);
    }
    const gap = holeAfter(drawn.body.at(-1)?.at ?? from, now, step);
    const was = drawn.whole.at(-1);
    if (was?.p !== mark || was.gap !== gap)
      drawn.whole = [...drawn.body, { t: 1, v: mark / drawn.first - 1, at: now, p: mark, ...(gap ? { gap } : {}) }];
    out[asset.id] = drawn.whole;
  }
  return out;
}

/** The start of a day is the price the exchange counts its own change from. Otherwise it is what was written down nearest to it. */
function firstOf(
  slices: readonly Slice[],
  back: Back,
  { quote, mark, from, weekAgo }: { quote: Quote; mark: number; from: Time; weekAgo: Scaled | null },
): number | null {
  if (back === '1D' && quote.change24h !== null) return mark / (1 + Number(quote.change24h));
  if (back === '1W' && weekAgo !== null) return Number(str(weekAgo));
  const away = (one: Slice) => Math.abs(one.at - from);
  const near = slices.reduce<Slice | null>((best, one) => (!best || away(one) < away(best) ? one : best), null);
  return near && away(near) <= (back === '1D' ? HOUR : DAY) / 2 ? near.p : null;
}

// ---------------------------------------------------------------- one asset

const STRETCHES = [1, 7, 30] as const;

/** `candles`: its own days, for a market whose days our service doesn't keep. */
export function factsOf(
  asset: Asset,
  assets: readonly Asset[],
  quotes: Quotes,
  { pasts, now, candles, prices, far }: { pasts: Pasts; now: Time; candles: readonly Candle[]; prices: Prices; far: FarthestDays | null },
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
    best: far?.up ? { at: far.up.at, change: far.up.move } : null,
    worst: far?.down ? { at: far.down.at, change: neg(far.down.move) } : null,
    alike: others.slice(0, 24).map(told),
    against: others
      .slice(-24)
      .reverse()
      .filter((x) => x.is < 0.3)
      .map(told),
  };
}
