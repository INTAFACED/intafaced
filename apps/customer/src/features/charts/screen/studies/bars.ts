import type { Candle } from '../../../../data/types';
import { chartValue } from '../../../../shared/chart-value';

export type Maybe = number | null;

export interface Bar {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: Maybe;
}

function volumeOf(candle: Candle): Maybe {
  if (candle.filled) return null;
  const v = chartValue(candle.v);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export const barOf = (candle: Candle): Bar => ({
  t: candle.t,
  o: chartValue(candle.o),
  h: chartValue(candle.h),
  l: chartValue(candle.l),
  c: chartValue(candle.c),
  v: volumeOf(candle),
});

const same = (a: Candle, b: Candle): boolean =>
  a === b || (a.t === b.t && a.c === b.c && a.h === b.h && a.l === b.l && a.o === b.o && a.v === b.v && a.filled === b.filled);

export function barReader(): (candles: readonly Candle[]) => readonly Bar[] {
  let candles: readonly Candle[] = [];
  let bars: readonly Bar[] = [];
  return (next) => {
    if (next === candles) return bars;
    const [before, read] = [candles, bars];
    candles = next;
    bars = next.map((candle, i) => (before[i] && same(before[i], candle) ? read[i]! : barOf(candle)));
    return bars;
  };
}
