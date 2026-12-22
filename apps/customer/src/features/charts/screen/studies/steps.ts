import type { Bar, Maybe } from './bars';
import { classicPivots, DAY_MS, sourceValue, type PriorDay, type SourceName } from './math';

export type Row = readonly Maybe[];

export interface Running {
  read(bars: readonly Bar[]): readonly Row[];
}

type Step<S> = (before: S, bars: readonly Bar[], at: number) => readonly [S, Row];

function running<S>(start: S, step: Step<S>): Running {
  let seen: readonly Bar[] = [];
  let beforeLast = start;
  const rows: Row[] = [];
  return {
    read: (bars) => {
      const last = seen.length - 1;
      const goesOn = last >= 0 && bars.length > last && seen.every((bar, i) => i === last || bar === bars[i]);
      let state = goesOn ? beforeLast : start;
      rows.length = goesOn ? last : 0;
      for (let at = rows.length; at < bars.length; at += 1) {
        if (at === bars.length - 1) beforeLast = state;
        const [next, row] = step(state, bars, at);
        state = next;
        rows.push(row);
      }
      seen = bars;
      return rows;
    },
  };
}

const perBar = (row: (bars: readonly Bar[], at: number) => Row): Running => running(null, (_, bars, at) => [null, row(bars, at)]);

interface Average {
  readonly count: number;
  readonly sum: number;
  readonly value: Maybe;
}
type Averaging = (was: Average, next: Maybe) => Average;
const NONE: Average = { count: 0, sum: 0, value: null };

const smoothed =
  (period: number, blend: (held: number, next: number) => number): Averaging =>
  (was, next) => {
    if (next === null) return NONE;
    if (was.value !== null) return { ...was, value: blend(was.value, next) };
    const count = was.count + 1;
    const sum = was.sum + next;
    return { count, sum, value: count === period ? sum / period : null };
  };

const exponential = (period: number): Averaging => {
  const a = 2 / (period + 1);
  return smoothed(period, (held, next) => a * next + (1 - a) * held);
};
const wilder = (period: number): Averaging => smoothed(period, (held, next) => (held * (period - 1) + next) / period);

const latest = (list: readonly Maybe[], next: Maybe, size: number): readonly Maybe[] => [...list, next].slice(-size);

function mean(list: readonly Maybe[], size: number): Maybe {
  if (list.length < size) return null;
  let sum = 0;
  for (const value of list) {
    if (value === null) return null;
    sum += value;
  }
  return sum / size;
}

function weightedMean(list: readonly Maybe[], size: number): Maybe {
  if (list.length < size) return null;
  let sum = 0;
  for (const [i, value] of list.entries()) {
    if (value === null) return null;
    sum += value * (i + 1);
  }
  return sum / ((size * (size + 1)) / 2);
}

const windowOf = (bars: readonly Bar[], at: number, size: number): readonly Bar[] | null =>
  at < size - 1 ? null : bars.slice(at - size + 1, at + 1);

function reach(bars: readonly Bar[], at: number, size: number): { high: number; low: number } | null {
  if (at < size - 1) return null;
  let high = -Infinity;
  let low = Infinity;
  for (let i = at - size + 1; i <= at; i += 1) {
    high = Math.max(high, bars[i]!.h);
    low = Math.min(low, bars[i]!.l);
  }
  return { high, low };
}

function middle(bars: readonly Bar[], at: number, size: number): Maybe {
  const range = reach(bars, at, size);
  return range === null ? null : (range.high + range.low) / 2;
}

function placeIn(value: number, low: number, high: number): Maybe {
  return high === low ? null : ((value - low) / (high - low)) * 100;
}

function trueRange(bars: readonly Bar[], at: number): number {
  const { h, l } = bars[at]!;
  const before = bars[at - 1]?.c;
  return before === undefined ? h - l : Math.max(h - l, Math.abs(h - before), Math.abs(l - before));
}

export const simpleAverage = (period: number, source: SourceName): Running =>
  perBar((bars, at) => {
    const held = windowOf(bars, at, period);
    return [
      held &&
        mean(
          held.map((bar) => sourceValue(bar, source)),
          period,
        ),
    ];
  });

export function exponentialAverage(period: number, source: SourceName): Running {
  const average = exponential(period);
  return running(NONE, (was, bars, at) => {
    const now = average(was, sourceValue(bars[at]!, source));
    return [now, [now.value]];
  });
}

const weightedAt = (bars: readonly Bar[], at: number, { period, source }: { period: number; source: SourceName }): Maybe => {
  const held = windowOf(bars, at, period);
  return (
    held &&
    weightedMean(
      held.map((bar) => sourceValue(bar, source)),
      period,
    )
  );
};

export const weightedAverage = (period: number, source: SourceName): Running =>
  perBar((bars, at) => [weightedAt(bars, at, { period, source })]);

export const hullSmoothing = (period: number): number => Math.max(1, Math.floor(Math.sqrt(period)));

export function hullAverage(period: number, source: SourceName): Running {
  const last = hullSmoothing(period);
  const half = { period: Math.max(1, Math.floor(period / 2)), source };
  const whole = { period, source };
  return running<readonly Maybe[]>([], (held, bars, at) => {
    const [quick, slow] = [weightedAt(bars, at, half), weightedAt(bars, at, whole)];
    const now = latest(held, quick === null || slow === null ? null : 2 * quick - slow, last);
    return [now, [weightedMean(now, last)]];
  });
}

interface Strength {
  readonly gain: Average;
  readonly loss: Average;
}
const NO_STRENGTH: Strength = { gain: NONE, loss: NONE };

const moveAt = (bars: readonly Bar[], at: number): Maybe => (at === 0 ? null : bars[at]!.c - bars[at - 1]!.c);

function strength(average: Averaging, was: Strength, move: Maybe): readonly [Strength, Maybe] {
  if (move === null) return [was, null];
  const now = { gain: average(was.gain, Math.max(move, 0)), loss: average(was.loss, Math.max(-move, 0)) };
  const [gain, loss] = [now.gain.value, now.loss.value];
  if (gain === null || loss === null || (gain === 0 && loss === 0)) return [now, null];
  return [now, loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)];
}

export function relativeStrength(period: number): Running {
  const average = wilder(period);
  return running(NO_STRENGTH, (was, bars, at) => {
    const [now, value] = strength(average, was, moveAt(bars, at));
    return [now, [value]];
  });
}

export interface StochasticStrengthPeriods {
  rsi: number;
  stoch: number;
  k: number;
  d: number;
}

export function stochasticStrength({ rsi, stoch, k, d }: StochasticStrengthPeriods): Running {
  const average = wilder(rsi);
  const start = { strength: NO_STRENGTH, values: [] as readonly Maybe[], raw: [] as readonly Maybe[], quick: [] as readonly Maybe[] };
  return running(start, (was, bars, at) => {
    const [now, value] = strength(average, was.strength, moveAt(bars, at));
    const values = latest(was.values, value, stoch);
    const known = values.filter((one) => one !== null);
    const place = value === null || known.length < stoch ? null : placeIn(value, Math.min(...known), Math.max(...known));
    const raw = latest(was.raw, place, k);
    const quickNow = mean(raw, k);
    const quick = latest(was.quick, quickNow, d);
    return [{ strength: now, values, raw, quick }, [quickNow, mean(quick, d)]];
  });
}

export function convergence(periods: { fast: number; slow: number; signal: number }): Running {
  const [fast, slow, signal] = [exponential(periods.fast), exponential(periods.slow), exponential(periods.signal)];
  return running({ fast: NONE, slow: NONE, signal: NONE }, (was, bars, at) => {
    const close = bars[at]!.c;
    const [quick, late] = [fast(was.fast, close), slow(was.slow, close)];
    const line = quick.value === null || late.value === null ? null : quick.value - late.value;
    const said = signal(was.signal, line);
    return [{ fast: quick, slow: late, signal: said }, [line, said.value, line === null || said.value === null ? null : line - said.value]];
  });
}

export const stochasticPlace = (k: number, d: number): Running =>
  running<readonly Maybe[]>([], (held, bars, at) => {
    const range = reach(bars, at, k);
    const quick = range && placeIn(bars[at]!.c, range.low, range.high);
    const now = latest(held, quick, d);
    return [now, [quick, mean(now, d)]];
  });

export const bands = (period: number, multiplier: number): Running =>
  perBar((bars, at) => {
    const held = windowOf(bars, at, period)?.map((bar) => bar.c);
    const mid = held ? mean(held, period) : null;
    if (!held || mid === null) return [null, null, null];
    const sigma = Math.sqrt(held.reduce((sum, close) => sum + (close - mid) ** 2, 0) / period);
    return [mid + multiplier * sigma, mid, mid - multiplier * sigma];
  });

export const sessionVwap = (): Running =>
  running({ day: Number.NaN, paid: 0, volume: 0 }, (was, bars, at) => {
    const bar = bars[at]!;
    const day = Math.floor(bar.t / DAY_MS);
    const held = day === was.day ? was : { day, paid: 0, volume: 0 };
    const now = { day, paid: held.paid + sourceValue(bar, 'typical') * (bar.v ?? 0), volume: held.volume + (bar.v ?? 0) };
    return [now, [now.volume === 0 ? null : now.paid / now.volume]];
  });

export const cloud = (periods: { quick: number; base: number; wide: number }): Running =>
  perBar((bars, at) => {
    const [quick, base] = [middle(bars, at, periods.quick), middle(bars, at, periods.base)];
    return [quick, base, bars[at]!.c, quick === null || base === null ? null : (quick + base) / 2, middle(bars, at, periods.wide)];
  });

export const volumeBars = (): Running => perBar((bars, at) => [bars[at]!.v]);

export function averageRange(period: number): Running {
  const average = wilder(period);
  return running(NONE, (was, bars, at) => {
    const now = average(was, trueRange(bars, at));
    return [now, [now.value]];
  });
}

export function trendStop(period: number, multiplier: number): Running {
  const average = wilder(period);
  const start = { range: NONE, stop: null as { upper: number; lower: number; rising: boolean } | null };
  return running(start, (was, bars, at) => {
    const range = average(was.range, trueRange(bars, at));
    if (range.value === null) return [{ range, stop: null }, [null, null]];
    const bar = bars[at]!;
    const mid = sourceValue(bar, 'median');
    const wide = { upper: mid + multiplier * range.value, lower: mid - multiplier * range.value };
    const held = was.stop;
    const before = bars[at - 1]?.c;
    const upper = held && before !== undefined && wide.upper >= held.upper && before <= held.upper ? held.upper : wide.upper;
    const lower = held && before !== undefined && wide.lower <= held.lower && before >= held.lower ? held.lower : wide.lower;
    const rising = held === null ? false : held.rising ? bar.c >= lower : bar.c > upper;
    return [{ range, stop: { upper, lower, rising } }, rising ? [lower, null] : [null, upper]];
  });
}

export function directional(period: number, smoothing: number): Running {
  const average = wilder(period);
  const strengthOf = wilder(smoothing);
  return running({ range: NONE, plus: NONE, minus: NONE, spread: NONE }, (was, bars, at) => {
    const [bar, before] = [bars[at]!, bars[at - 1]];
    if (!before) return [was, [null, null, null]];
    const [rise, fall] = [bar.h - before.h, before.l - bar.l];
    const now = {
      range: average(was.range, trueRange(bars, at)),
      plus: average(was.plus, rise > fall && rise > 0 ? rise : 0),
      minus: average(was.minus, fall > rise && fall > 0 ? fall : 0),
      spread: was.spread,
    };
    if (!now.range.value) return [now, [null, null, null]];
    const [plus, minus] = [(100 * (now.plus.value ?? 0)) / now.range.value, (100 * (now.minus.value ?? 0)) / now.range.value];
    const spread = strengthOf(was.spread, plus + minus === 0 ? 0 : (100 * Math.abs(plus - minus)) / (plus + minus));
    return [{ ...now, spread }, [spread.value, plus, minus]];
  });
}

export function rangeChannel(periods: { middle: number; range: number }, multiplier: number): Running {
  const [average, ranged] = [exponential(periods.middle), wilder(periods.range)];
  return running({ mid: NONE, range: NONE }, (was, bars, at) => {
    const now = { mid: average(was.mid, bars[at]!.c), range: ranged(was.range, trueRange(bars, at)) };
    const [mid, range] = [now.mid.value, now.range.value];
    if (mid === null || range === null) return [now, [null, mid, null]];
    return [now, [mid + multiplier * range, mid, mid - multiplier * range]];
  });
}

export const reachChannel = (period: number): Running =>
  perBar((bars, at) => {
    const range = reach(bars, at, period);
    return range === null ? [null, null, null] : [range.high, (range.high + range.low) / 2, range.low];
  });

export const balanceVolume = (): Running =>
  running(0, (was, bars, at) => {
    const before = bars[at - 1]?.c;
    const move = before === undefined ? 0 : Math.sign(bars[at]!.c - before);
    const now = was + move * (bars[at]!.v ?? 0);
    return [now, [now]];
  });

const DEVIATIONS = 0.015;
export const commodityChannel = (period: number): Running =>
  perBar((bars, at) => {
    const held = windowOf(bars, at, period)?.map((bar) => sourceValue(bar, 'typical'));
    const mid = held ? mean(held, period) : null;
    if (!held || mid === null) return [null];
    const spread = held.reduce((sum, value) => sum + Math.abs(value - mid), 0) / period;
    return [spread === 0 ? null : (held[period - 1]! - mid) / (DEVIATIONS * spread)];
  });

export const moneyFlow = (period: number): Running =>
  perBar((bars, at) => {
    if (at < period) return [null];
    let [inward, outward] = [0, 0];
    for (let i = at - period + 1; i <= at; i += 1) {
      const [now, before] = [sourceValue(bars[i]!, 'typical'), sourceValue(bars[i - 1]!, 'typical')];
      const flow = now * (bars[i]!.v ?? 0);
      if (now > before) inward += flow;
      if (now < before) outward += flow;
    }
    return [inward + outward === 0 ? null : (100 * inward) / (inward + outward)];
  });

interface Turning {
  readonly rising: boolean;
  readonly extreme: number;
  readonly pace: number;
  readonly next: number;
}

export function parabolicStop(step: number, most: number): Running {
  return running<Turning | null>(null, (was, bars, at) => {
    const [bar, before] = [bars[at]!, bars[at - 1]];
    if (!before) return [null, [null]];
    const clearOf = (stop: number, rising: boolean) => (rising ? Math.min(stop, before.l, bar.l) : Math.max(stop, before.h, bar.h));
    const rose = before.l - bar.l <= Math.max(bar.h - before.h, 0);
    const held = was ?? { rising: rose, extreme: rose ? bar.h : bar.l, pace: step, next: rose ? before.l : before.h };
    const turned = was !== null && (held.rising ? bar.l <= held.next : bar.h >= held.next);
    const rising = held.rising !== turned;
    const further = rising ? bar.h > held.extreme : bar.l < held.extreme;
    const extreme = turned || further ? (rising ? bar.h : bar.l) : held.extreme;
    const pace = turned ? step : further ? Math.min(held.pace + step, most) : held.pace;
    const stop = turned ? clearOf(held.extreme, rising) : held.next;
    return [{ rising, extreme, pace, next: clearOf(stop + pace * (extreme - stop), rising) }, [stop]];
  });
}

interface Day extends PriorDay {
  readonly key: number;
  readonly first: number;
  readonly last: number;
}

function priorDays(stepMs: number, levels: (prior: PriorDay | null) => Row): Running {
  const start = { day: null as Day | null, prior: null as PriorDay | null };
  return running(start, (was, bars, at) => {
    const { t, h: high, l: low, c: close } = bars[at]!;
    const key = Math.floor(t / DAY_MS);
    const { day } = was;
    if (day?.key === key) {
      const grown = { ...day, last: t, close, high: Math.max(day.high, high), low: Math.min(day.low, low) };
      return [{ day: grown, prior: was.prior }, levels(was.prior)];
    }
    const whole = day?.key === key - 1 && day.first === day.key * DAY_MS && day.last + stepMs >= key * DAY_MS;
    const prior = whole ? { high: day.high, low: day.low, close: day.close } : null;
    return [{ day: { key, first: t, last: t, high, low, close }, prior }, levels(prior)];
  });
}

export const PIVOT_LEVELS = ['P', 'R1', 'R2', 'R3', 'S1', 'S2', 'S3'] as const;

const priorRow = (prior: PriorDay | null): Row => (prior ? [prior.high, prior.low, prior.close] : [null, null, null]);

export const priorDayLevels = (stepMs: number): Running => priorDays(stepMs, priorRow);

export const pivotLevels = (stepMs: number): Running =>
  priorDays(stepMs, (prior) => {
    const levels = prior && classicPivots(prior);
    return [...priorRow(prior), ...PIVOT_LEVELS.map((name) => levels && levels[name])];
  });
