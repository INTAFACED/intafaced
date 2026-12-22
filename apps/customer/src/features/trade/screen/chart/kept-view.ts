import type { Candle } from '../../../../data/types';
import type { ChartApi } from '../../../charts';

type Scale = Pick<
  ReturnType<ChartApi['timeScale']>,
  'getVisibleLogicalRange' | 'getVisibleRange' | 'setVisibleLogicalRange' | 'timeToIndex' | 'scrollToRealTime' | 'applyOptions'
> & { options?(): { rightOffsetPixels?: number } };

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

function showNewest(scale: Scale, barSpacing: number | undefined): void {
  const rightOffsetPixels = scale.options?.().rightOffsetPixels;
  if (rightOffsetPixels === undefined) return scale.scrollToRealTime();
  scale.applyOptions({ ...(barSpacing === undefined ? {} : { barSpacing }), rightOffsetPixels });
}

export function showKeptView(scale: Scale, view: KeptView | null, candles: readonly Candle[], barSpacing?: number): void {
  const oldest = candles[0];
  const last = view && oldest && view.until >= seconds(oldest) ? candles.findLast((bar) => seconds(bar) <= view.until) : undefined;
  const at = last ? scale.timeToIndex(seconds(last)) : null;
  if (!view || at === null) return showNewest(scale, barSpacing);
  scale.setVisibleLogicalRange({ from: at - view.bars, to: at });
}

export function onceEveryLineHasItsCandles(show: () => void): void {
  queueMicrotask(show);
}
