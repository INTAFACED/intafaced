/** Time on the chart: which intervals there are, how a coarse candle is joined from finer ones, and where the data has holes. */
import type { Candle, Step, Time, Trade } from '../../../plug.ts';

/** "1m", "45m", "2h", "3d", "1w", "1M". The plug knows seven of them; the others are joined here. */
export type Interval = string;

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const PLUG: readonly [Step, number][] = [
  ['1w', 7 * DAY],
  ['1d', DAY],
  ['4h', 4 * HOUR],
  ['1h', HOUR],
  ['15m', 15 * MINUTE],
  ['5m', 5 * MINUTE],
  ['1m', MINUTE],
];
const UNIT: Record<string, number> = { m: MINUTE, h: HOUR, d: DAY, w: 7 * DAY, M: 30 * DAY };

export const INTERVALS: readonly Interval[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w', '1M'];
export const FAVOURITES: readonly Interval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

const count = (iv: Interval): number => Number(iv.slice(0, -1));
const unit = (iv: Interval): string => iv.slice(-1);
/** How long it lasts. A month is only roughly this long: use `closes` for the true end. */
export const lasts = (iv: Interval): number => count(iv) * (UNIT[unit(iv)] as number);

/** What a person types: "45", "45m", "2H", "1 day". A bare number is minutes, "1M" a month. Null when it can't be one. */
export function readInterval(text: string): Interval | null {
  const m = /^\s*(\d{1,4})\s*([a-zA-Z]*)\s*$/.exec(text);
  if (!m) return null;
  const word = m[2] as string;
  const u = word === 'M' || /^mo/i.test(word) ? 'M' : (word[0] ?? 'm').toLowerCase();
  let n = Number(m[1]);
  if (!UNIT[u] || n < 1) return null;
  if (u === 'm' && n % 1440 === 0) return readInterval(`${n / 1440}d`);
  if (u === 'm' && n % 60 === 0) return readInterval(`${n / 60}h`);
  if (u === 'h' && n % 24 === 0) return readInterval(`${n / 24}d`);
  if (u === 'd' && n === 7) return '1w';
  if ((u === 'm' || u === 'h') && n * (UNIT[u] as number) > DAY) return null;
  if (u === 'M' && 12 % n) return null;
  if ((u === 'd' && n > 90) || (u === 'w' && n > 13)) return null;
  return `${n}${u}`;
}

/** The plug's own interval it is made of. */
export function madeOf(iv: Interval): Step {
  if (unit(iv) === 'M') return '1d';
  const ms = lasts(iv);
  return (PLUG.find(([name, step]) => ms % step === 0 && (name !== '1w' || unit(iv) === 'w')) as [Step, number])[0];
}
export const isOwn = (iv: Interval): boolean => madeOf(iv) !== iv;

/** When the candle that holds `t` opened. Everything is UTC, weeks begin on Monday, and an odd step begins again with each day. */
export function opens(t: Time, iv: Interval): Time {
  const u = unit(iv),
    n = count(iv);
  if (u === 'M') {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / n) * n, 1);
  }
  const ms = lasts(iv);
  if (u === 'w') return Math.floor((t - 4 * DAY) / ms) * ms + 4 * DAY; // 1970 began on a Thursday
  if (u === 'd') return Math.floor(t / ms) * ms;
  const day = Math.floor(t / DAY) * DAY;
  return day + Math.floor((t - day) / ms) * ms;
}
/** When the candle that opened at `open` closes. */
export function closes(open: Time, iv: Interval): Time {
  const u = unit(iv);
  if (u === 'M') {
    const d = new Date(open);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + count(iv), 1);
  }
  if (u === 'w' || u === 'd') return open + lasts(iv);
  return Math.min(open + lasts(iv), Math.floor(open / DAY) * DAY + DAY);
}

/** Coarse candles from finer ones. The first one is left out when its beginning is missing: half a candle isn't one. `cut`: we know that it is whole. */
export function join(list: readonly Candle[], iv: Interval, cut = false): readonly Candle[] {
  if (!isOwn(iv) || !list.length) return list;
  const out: Candle[] = [];
  let open = Number.NaN;
  for (const c of list) {
    const t = opens(c.t, iv);
    const now = out.at(-1);
    if (t !== open || !now) {
      out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
      open = t;
    } else {
      now.h = Math.max(now.h, c.h);
      now.l = Math.min(now.l, c.l);
      now.c = c.c;
      now.v += c.v;
    }
  }
  if (!cut && out.length > 1 && (list[0] as Candle).t !== (out[0] as Candle).t) out.shift();
  return out;
}

const WIDEST = 40;
export const isHole = (c: Candle): boolean => c.c !== c.c;
/**
 * One place on the chart for each candle, and empty places where the market gave none. A short hole keeps its true width; a long
 * one is cut to forty places, so that a market that slept for a month doesn't push everything off the screen.
 */
export function places(list: readonly Candle[], iv: Interval): Candle[] {
  const out: Candle[] = [];
  for (const c of list) {
    const before = out.at(-1);
    if (before) {
      let t = closes(before.t, iv);
      if (t < c.t) {
        const missing: Time[] = [];
        const most = (c.t - t) / lasts(iv);
        if (most <= WIDEST * 2) for (; t < c.t; t = closes(t, iv)) missing.push(t);
        else for (let i = 0; i < WIDEST; i++) missing.push(t + Math.floor(((c.t - t) * i) / WIDEST));
        for (const at of missing) out.push({ t: at, o: Number.NaN, h: Number.NaN, l: Number.NaN, c: Number.NaN, v: 0 });
      }
    }
    out.push(c);
  }
  return out;
}

/** Where a moment lies among the places, as a fraction: 12.5 is halfway through the thirteenth. Before and after the data it goes on evenly. */
export function placeOf(list: readonly Candle[], t: Time, iv: Interval): number {
  const n = list.length;
  if (!n) return 0;
  const first = (list[0] as Candle).t,
    last = (list[n - 1] as Candle).t,
    step = lasts(iv);
  if (t < first) return (t - first) / step;
  if (t >= last) return n - 1 + (t - last) / step;
  let lo = 0,
    hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as Candle).t <= t) lo = mid;
    else hi = mid;
  }
  const a = (list[lo] as Candle).t,
    b = (list[hi] as Candle).t;
  return lo + (t - a) / (b - a);
}
/** The other way round: the moment at a place. */
export function timeAt(list: readonly Candle[], place: number, iv: Interval): Time {
  const n = list.length;
  if (!n) return 0;
  const step = lasts(iv);
  if (place <= 0) return (list[0] as Candle).t + place * step;
  if (place >= n - 1) return (list[n - 1] as Candle).t + (place - n + 1) * step;
  const i = Math.floor(place),
    a = (list[i] as Candle).t,
    b = (list[i + 1] as Candle).t;
  return a + (b - a) * (place - i);
}

/** Smoothed candles. Each opens in the middle of the one before, so the colour turns later and stays longer. Not prices anybody paid. */
export function heikin(list: readonly Candle[]): Candle[] {
  const out: Candle[] = [];
  let o = Number.NaN,
    c = Number.NaN;
  for (const b of list) {
    if (isHole(b)) {
      out.push(b);
      continue;
    }
    const close = (b.o + b.h + b.l + b.c) / 4;
    const open = o === o ? (o + c) / 2 : (b.o + b.c) / 2;
    out.push({ t: b.t, o: open, h: Math.max(b.h, open, close), l: Math.min(b.l, open, close), c: close, v: b.v });
    o = open;
    c = close;
  }
  return out;
}
/** The exchange lists its newest 5,000 candles of a step, and nothing before them. */
const LISTED = 4_500;
/** The interval on which a trade is some thirty to ninety candles long. One of long ago stands on a coarser one, because the fine candles are gone. */
export const fitting = (t: Pick<Trade, 'openedAt' | 'closedAt'>, now: Time = Date.now()): Interval =>
  ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d'].find(
    (iv) => (t.closedAt - t.openedAt) / lasts(iv) <= 90 && (now - t.openedAt) / lasts(madeOf(iv)) <= LISTED,
  ) ?? '1w';
