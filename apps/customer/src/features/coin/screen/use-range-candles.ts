import { useContext, useState } from 'react';
import { ChartSourceContext, useChartCandles, type Candle, type Loadable } from './deps';
import { candleLadder, type RangeSpec } from './ranges';

export function useRangeCandles(
  symbol: string,
  range: RangeSpec,
): { candles: Loadable<Candle[]>; interval: RangeSpec['interval']; limit: number } {
  const source = useContext(ChartSourceContext);
  const hourly = source.kind === 'venue' && range.id === '1D' && source.intervals.includes('1h');
  const ladder = hourly ? [range, { interval: '1h' as const, limit: 24 }] : candleLadder(range.id);
  const key = source.kind + `${symbol}:${range.id}`;
  const [step, setStep] = useState<{ key: string; index: number }>({ key, index: 0 });
  const index = step.key === key ? Math.min(step.index, ladder.length - 1) : 0;
  const spec = ladder[index]!;
  const loaded = useChartCandles(symbol, spec.interval, spec.limit);
  const thin =
    index < ladder.length - 1 &&
    (hourly
      ? loaded.status === 'error' || loaded.status === 'empty' || (loaded.status === 'ready' && !loaded.data.some((c) => !c.filled))
      : loaded.status === 'ready' && loaded.data.length < 2);
  if (thin) setStep({ key, index: index + 1 });
  return { candles: thin ? { status: 'loading' } : loaded, interval: spec.interval, limit: spec.limit };
}

export function useDayCandles(symbol: string): Loadable<Candle[]> {
  const day = candleLadder('1D')[0]!;
  return useChartCandles(symbol, day.interval, day.limit);
}
