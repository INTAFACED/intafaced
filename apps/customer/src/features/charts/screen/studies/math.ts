import type { Candle } from '../../../../data/types';
import { chartValue } from '../../../../shared/chart-value';
import { barOf, type Bar, type Maybe } from './bars';

export const DAY_MS = 86_400_000;

export const SOURCES = ['close', 'open', 'high', 'low', 'median', 'typical', 'weighted'] as const;
export type SourceName = (typeof SOURCES)[number];

export function sourceValue({ o, h, l, c }: Bar, source: SourceName): number {
  switch (source) {
    case 'close':
      return c;
    case 'open':
      return o;
    case 'high':
      return h;
    case 'low':
      return l;
    case 'median':
      return (h + l) / 2;
    case 'typical':
      return (h + l + c) / 3;
    case 'weighted':
      return (h + l + 2 * c) / 4;
  }
}

export function roundToDecimals(value: number, digits: number): number {
  const factor = 10 ** digits;
  const rounded = Math.round(Number((Math.abs(value) * factor).toPrecision(15))) / factor;
  return value < 0 ? -rounded : rounded;
}

export const formatAt = (value: number, digits: number): string => roundToDecimals(value, digits).toFixed(digits);

export function sma(values: readonly Maybe[], period: number): Maybe[] {
  return values.map((_, i) => {
    if (i < period - 1) return null;
    let sum = 0;
    for (let k = i - period + 1; k <= i; k += 1) {
      const v = values[k];
      if (v === null || v === undefined) return null;
      sum += v;
    }
    return sum / period;
  });
}

export interface PriorDay {
  high: number;
  low: number;
  close: number;
}

export interface PivotLevels {
  P: number;
  R1: number;
  R2: number;
  R3: number;
  S1: number;
  S2: number;
  S3: number;
}

export function classicPivots(prior: PriorDay): PivotLevels {
  const { high: H, low: L, close: C } = prior;
  const P = (H + L + C) / 3;
  return {
    P,
    R1: 2 * P - L,
    S1: 2 * P - H,
    R2: P + (H - L),
    S2: P - (H - L),
    R3: H + 2 * (P - L),
    S3: L - 2 * (H - P),
  };
}

export type Signal = 1 | 0 | -1;
export interface RatingSignal {
  id: string;
  label: string;
  value: Signal | null;
}
export interface RatingCounts {
  buy: number;
  neutral: number;
  sell: number;
  missing: number;
}

export function countSignals(signals: readonly RatingSignal[]): RatingCounts {
  const counts: RatingCounts = { buy: 0, neutral: 0, sell: 0, missing: 0 };
  for (const s of signals) {
    if (s.value === null) counts.missing += 1;
    else if (s.value === 1) counts.buy += 1;
    else if (s.value === -1) counts.sell += 1;
    else counts.neutral += 1;
  }
  return counts;
}

export function ratingScore(signals: readonly RatingSignal[], weights: Readonly<Record<string, number | null | undefined>>): number | null {
  let total = 0;
  let weightSum = 0;
  for (const s of signals) {
    const w = weights[s.id];
    if (w === null || w === undefined) return null;
    if (s.value === null) continue;
    total += w * s.value;
    weightSum += w;
  }
  return weightSum > 0 ? total / weightSum : null;
}

export interface Print {
  t: number;
  side: 'buy' | 'sell';
  amount: string;
  price: string;
}

export function tapeCoveredFrom(prints: readonly Print[], stepMs: number): number | null {
  if (prints.length === 0) return null;
  const first = prints.reduce((min, p) => Math.min(min, p.t), Number.POSITIVE_INFINITY);
  const bucketStart = Math.floor(first / stepMs) * stepMs;
  return first === bucketStart ? bucketStart : bucketStart + stepMs;
}

export function volumeDelta(bars: readonly Candle[], prints: readonly Print[], stepMs: number) {
  const coveredFrom = tapeCoveredFrom(prints, stepMs);
  const index = new Map<number, number>();
  bars.forEach((bar, i) => index.set(bar.t, i));
  const buy: number[] = bars.map(() => 0);
  const sell: number[] = bars.map(() => 0);
  const seen: boolean[] = bars.map(() => false);
  for (const print of prints) {
    const i = index.get(Math.floor(print.t / stepMs) * stepMs);
    if (i === undefined) continue;
    seen[i] = true;
    if (print.side === 'buy') buy[i] = buy[i]! + chartValue(print.amount);
    else sell[i] = sell[i]! + chartValue(print.amount);
  }
  return bars.map((bar, i) => {
    if (!seen[i] || coveredFrom === null || bar.t < coveredFrom) return null;
    return { buy: buy[i]!, sell: sell[i]!, delta: buy[i]! - sell[i]! };
  });
}

export function cumulative(values: readonly Maybe[]): Maybe[] {
  let total = 0;
  return values.map((v) => {
    if (v === null) return null;
    total += v;
    return total;
  });
}

interface ProfileBin {
  low: number;
  high: number;
  buy: number;
  sell: number;
}
export interface Profile {
  bins: ProfileBin[];
  poc: number | null;
}

export function volumeProfile(prints: readonly Print[], count: number): Profile | null {
  if (prints.length === 0 || count < 1) return null;
  const prices = prints.map((p) => chartValue(p.price));
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const width = (hi - lo) / count;
  const bins: ProfileBin[] = Array.from({ length: count }, (_, i) => ({
    low: width === 0 ? lo : lo + i * width,
    high: width === 0 ? hi : lo + (i + 1) * width,
    buy: 0,
    sell: 0,
  }));
  prints.forEach((print, n) => {
    const raw = width === 0 ? 0 : Math.floor((prices[n]! - lo) / width);
    const bin = bins[Math.min(Math.max(raw, 0), count - 1)]!;
    if (print.side === 'buy') bin.buy += chartValue(print.amount);
    else bin.sell += chartValue(print.amount);
  });
  let poc: number | null = null;
  let best = -1;
  bins.forEach((bin, i) => {
    const total = bin.buy + bin.sell;
    if (total > best) {
      best = total;
      poc = i;
    }
  });
  return { bins, poc };
}

export function higherTimeframeSma(
  bars: readonly Candle[],
  higher: readonly Candle[],
  period: number,
  source: SourceName,
  stepMs: number,
  higherStepMs: number,
): Maybe[] {
  const values = sma(
    higher.map((candle) => sourceValue(barOf(candle), source)),
    period,
  );
  let k = -1;
  return bars.map((bar) => {
    const closedBy = bar.t + stepMs;
    while (k + 1 < higher.length && higher[k + 1]!.t + higherStepMs <= closedBy) k += 1;
    return k >= 0 ? (values[k] ?? null) : null;
  });
}
