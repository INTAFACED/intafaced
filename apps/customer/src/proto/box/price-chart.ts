import { useSyncExternalStore } from 'react';
import { sleep } from '@intafaced/contracts/sleep';
import { dec, SCALE, type Scaled } from '../../data/decimal';
import { whenShown } from './shown';
import { coinOf, getWorld, readVenue, type DayBars } from './store';

export const RANGES = ['day', 'week', 'month', 'year'] as const;
export type Range = (typeof RANGES)[number];
export const RANGE_LABEL: Record<Range, string> = { day: '1D', week: '1W', month: '1M', year: '1Y' };
export const RANGE_WORDS: Record<Range, string> = { day: 'past day', week: 'past week', month: 'past month', year: 'past year' };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ASK: Record<Range, { interval: string; step: number; limit: number }> = {
  day: { interval: '1h', step: HOUR, limit: 24 },
  week: { interval: '1h', step: HOUR, limit: 168 },
  month: { interval: '4h', step: 4 * HOUR, limit: 180 },
  year: { interval: '1d', step: DAY, limit: 365 },
};

const DAY_BARS_WITH_CLOSE = 25;
export const CHART_FRESH_MS = 5 * 60_000;
const TRY_AGAIN_MS = 1_000;

export type Point = { at: number; price: Scaled };
export type PriceLine = { points: readonly Point[]; close: Scaled | null; test: boolean; short: boolean };
type Entry = { line: PriceLine | null; readAt: number | null; loading: boolean };

export type Bar = { openAt: string; closePrice: string };

export function lineOf(bars: readonly Bar[], asOf: string | undefined, range: Range, test = false): PriceLine | null {
  const { step, limit } = ASK[range];
  const all = bars
    .map((b) => ({ from: Date.parse(b.openAt), price: dec(b.closePrice) }))
    .filter((b): b is { from: number; price: Scaled } => Number.isFinite(b.from) && b.price !== null);
  const read = all.slice(-limit);
  const last = read.at(-1);
  if (!last || read.length < 2) return null;
  const told = asOf ? Date.parse(asOf) : Number.NaN;
  const end = Number.isFinite(told) ? told : last.from + step;
  const midnight = Math.floor(last.from / DAY) * DAY;
  return {
    points: read.map((b) => ({ at: Math.max(b.from, Math.min(b.from + step, end)), price: b.price })),
    close: range === 'day' ? (all.findLast((b) => b.from + step === midnight)?.price ?? null) : null,
    test,
    short: last.from - read[0]!.from < (limit - 1) * step * 0.9,
  };
}

let range: Range = 'day';
let kept: Readonly<Record<string, Entry>> = {};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const tell = () => listeners.forEach((listener) => listener());
const keyFor = (coin: string, of: Range) => `${coin}:${of}`;
const put = (key: string, entry: Entry) => {
  kept = { ...kept, [key]: entry };
  tell();
};

export const getRange = () => range;
export const useRange = () => useSyncExternalStore(subscribe, getRange, getRange);
export function setRange(next: Range) {
  if (next === range) return;
  range = next;
  tell();
}
export const stepRange = (by: 1 | -1) => setRange(RANGES[(RANGES.indexOf(range) + by + RANGES.length) % RANGES.length]!);
export function forgetCharts() {
  range = 'day';
  kept = {};
  tell();
}

const dayLines = new WeakMap<DayBars, Entry>();
function entryOf(coin: string, of: Range): Entry | undefined {
  const own = kept[keyFor(coin, of)];
  const day = of === 'day' ? getWorld().days[coin] : undefined;
  if (!day || own) return own;
  let entry = dayLines.get(day);
  if (!entry) {
    entry = { line: lineOf(day.bars, day.asOf, 'day', day.test), readAt: day.readAt, loading: false };
    dayLines.set(day, entry);
  }
  return entry;
}
export const usePriceLine = (coin: string, of: Range) => {
  const get = () => entryOf(coin, of);
  return useSyncExternalStore(subscribe, get, get);
};

export async function loadChart(coin: string, of: Range): Promise<void> {
  const key = keyFor(coin, of);
  const had = entryOf(coin, of);
  if (had?.loading || (had?.readAt != null && performance.now() - had.readAt < CHART_FRESH_MS)) return;
  const market = coinOf(coin);
  const symbol = market?.perp ?? market?.spot;
  if (!symbol) return;
  put(key, { line: had?.line ?? null, readAt: had?.readAt ?? null, loading: true });
  const { interval, limit } = ASK[of];
  const ask = async () => {
    await whenShown();
    return readVenue(
      `chart-candles?interval=${interval}&limit=${of === 'day' ? DAY_BARS_WITH_CLOSE : limit}&symbol=${encodeURIComponent(symbol)}`,
    );
  };
  let answer = await ask();
  if (!Array.isArray(answer?.value)) {
    await sleep(TRY_AGAIN_MS);
    answer = await ask();
  }
  if (!Array.isArray(answer?.value)) return put(key, { line: had?.line ?? null, readAt: had?.readAt ?? null, loading: false });
  const asOf = typeof answer.asOf === 'string' ? answer.asOf : undefined;
  put(key, { line: lineOf(answer.value as Bar[], asOf, of, answer.test === true), readAt: performance.now(), loading: false });
}

export type Scale = { low: Scaled; high: Scaled; ticks: readonly Scaled[]; places: number };
const STEPS = [1n, 2n, 5n, 10n] as const;
export function scaleOf(values: readonly Scaled[]): Scale {
  let low = values[0] ?? 0n;
  let high = low;
  for (const v of values) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  const span = high > low ? high - low : low > 0n ? low / 100n : SCALE;
  const edge = span / 12n;
  low -= edge;
  high += edge;
  const rough = (high - low) / 3n || 1n;
  const power = 10n ** BigInt(rough.toString().length - 1);
  const step = power * STEPS.find((s) => s * power >= rough)!;
  const ticks: Scaled[] = [];
  for (let at = (low / step + (low > 0n ? 1n : 0n)) * step; at <= high; at += step) ticks.push(at);
  const zeros = /0*$/.exec(step.toString())![0].length;
  return { low, high, ticks, places: Math.max(0, 18 - zeros) };
}
export const heightOf = (scale: Scale, value: Scaled): number =>
  Math.round(Number(((scale.high - value) * 100_000n) / (scale.high - scale.low))) / 1_000;

export function placeOf(points: readonly Point[], i: number): number {
  const first = points[0]!.at;
  const all = points.at(-1)!.at - first;
  return all > 0 ? ((points[i]!.at - first) / all) * 100 : 0;
}
export function nearestTo(points: readonly Point[], x: number): number {
  let best = 0;
  for (let i = 1; i < points.length; i += 1) if (Math.abs(placeOf(points, i) - x) < Math.abs(placeOf(points, best) - x)) best = i;
  return best;
}

export function ageWords(ms: number): string | null {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return null;
  const [count, unit] =
    minutes < 60 ? [minutes, 'minute'] : minutes < 24 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1_440), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}
const agePrice = () => {
  const { readAt } = getWorld();
  return readAt > 0 ? ageWords(performance.now() - readAt) : null;
};
const clockListeners = new Set<() => void>();
let clock: ReturnType<typeof setInterval> | null = null;
const tick = () => clockListeners.forEach((listener) => listener());
function onClock(listener: () => void) {
  clockListeners.add(listener);
  clock ??= setInterval(tick, 1_000);
  document.addEventListener('visibilitychange', listener);
  return () => {
    clockListeners.delete(listener);
    document.removeEventListener('visibilitychange', listener);
    if (clockListeners.size || clock === null) return;
    clearInterval(clock);
    clock = null;
  };
}
export const usePriceAge = () => useSyncExternalStore(onClock, agePrice, agePrice);
