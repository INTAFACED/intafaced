import type { Candle } from '../../../../data/types';
import type { ChartApi } from '../../../charts';

type Scale = Pick<
  ReturnType<ChartApi['timeScale']>,
  'getVisibleLogicalRange' | 'getVisibleRange' | 'setVisibleLogicalRange' | 'timeToIndex' | 'scrollToRealTime'
>;

export interface KeptView {
  until: number;
  bars: number;
}

const seconds = (bar: Candle) => Math.floor(bar.t / 1000);

export function viewIntoThePast(scale: Scale | undefined, drawn: readonly Candle[] | null): KeptView | null {
  const newest = drawn?.[drawn.length - 1];
  if (!scale || !newest) return null;
  const range = scale.getVisibleLogicalRange();
  const at = scale.timeToIndex(seconds(newest));
  const until = scale.getVisibleRange()?.to;
  if (!range || at === null || until === undefined || range.to >= at) return null;
  return { until, bars: range.to - range.from };
}

export function showKeptView(scale: Scale, view: KeptView | null, candles: readonly Candle[]): void {
  const oldest = candles[0];
  const last = view && oldest && view.until >= seconds(oldest) ? candles.findLast((bar) => seconds(bar) <= view.until) : undefined;
  const at = last ? scale.timeToIndex(seconds(last)) : null;
  if (!view || at === null) return scale.scrollToRealTime();
  scale.setVisibleLogicalRange({ from: at - view.bars, to: at });
}

export function onceEveryLineHasItsCandles(show: () => void): void {
  queueMicrotask(show);
}
