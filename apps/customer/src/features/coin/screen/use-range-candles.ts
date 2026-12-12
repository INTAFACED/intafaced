import { useState } from 'react';
import { useChartCandles, type Candle, type Loadable } from './deps';
import { candleLadder, type RangeSpec } from './ranges';

export function useRangeCandles(
  symbol: string,
  range: RangeSpec,
): { candles: Loadable<Candle[]>; interval: RangeSpec['interval']; limit: number } {
  const ladder = candleLadder(range.id);
  const key = `${symbol}:${range.id}`;
  const [step, setStep] = useState<{ key: string; index: number }>({ key, index: 0 });
  const index = step.key === key ? Math.min(step.index, ladder.length - 1) : 0;
  const spec = ladder[index]!;
  const loaded = useChartCandles(symbol, spec.interval, spec.limit);
  const thin = loaded.status === 'ready' && loaded.data.length < 2 && index < ladder.length - 1;
  if (thin) setStep({ key, index: index + 1 });
  return { candles: thin ? { status: 'loading' } : loaded, interval: spec.interval, limit: spec.limit };
}

/** The past day's 5-minute candles: the chart's own 1D read, so on 1D it is one request, not two. */
export function useDayCandles(symbol: string): Loadable<Candle[]> {
  const day = candleLadder('1D')[0]!;
  return useChartCandles(symbol, day.interval, day.limit);
}
