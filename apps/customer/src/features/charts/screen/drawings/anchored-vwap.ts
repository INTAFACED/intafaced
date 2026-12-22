import type { Candle } from '../../../../data/types';
import { barOf } from '../studies/bars';
import { sourceValue } from '../studies/math';
import { priceFromNumber, type Decimal } from './decimal';
import { barPlaceAt, type Drawing } from './model';

export type AverageGap = 'outside' | 'no-volume';
export type AnchoredAverage = readonly { readonly time: number; readonly value: number }[] | AverageGap;

const read = new WeakMap<readonly Candle[], Map<number, AnchoredAverage>>();

function averageOf(bars: readonly Candle[], from: number): AnchoredAverage {
  const points: { time: number; value: number }[] = [];
  let [paid, volume] = [0, 0];
  for (const candle of bars.slice(from)) {
    const bar = barOf(candle);
    paid += sourceValue(bar, 'typical') * (bar.v ?? 0);
    volume += bar.v ?? 0;
    if (volume > 0) points.push({ time: Math.floor(bar.t / 1000), value: paid / volume });
  }
  return points.length === 0 ? 'no-volume' : points;
}

export function anchoredAverage(bars: readonly Candle[], barTimes: readonly number[], time: number): AnchoredAverage {
  const from = barPlaceAt(barTimes, time);
  if (from === null || from < 0 || from >= bars.length) return 'outside';
  let lines = read.get(bars);
  if (!lines) read.set(bars, (lines = new Map()));
  const known = lines.get(from) ?? averageOf(bars, from);
  lines.set(from, known);
  return known;
}

export const averageNow = (line: Exclude<AnchoredAverage, AverageGap>, tick: Decimal): Decimal | null =>
  priceFromNumber(line.at(-1)!.value, tick);

export function ontoCandles(kind: Drawing['kind'], points: Drawing['points'], barTimes: readonly number[]): Drawing['points'] {
  const [first, last] = [barTimes[0], barTimes.at(-1)];
  if (kind !== 'anchoredVwap' || first === undefined || last === undefined) return points;
  return points.map((point) => ({ ...point, time: Math.min(Math.max(point.time, first), last) }));
}

export function oldestAnchor(drawings: readonly Drawing[]): number | null {
  const anchors = drawings.filter((one) => one.kind === 'anchoredVwap').map((one) => one.points[0]!.time);
  return anchors.length === 0 ? null : Math.min(...anchors) * 1000;
}
