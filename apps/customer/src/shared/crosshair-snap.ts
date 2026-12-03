/**
 * Snaps a Lightweight Charts crosshair to one price of the main series' bar under the pointer: its open, high, low or
 * close, the nearest of the four (`ohlc`), or a line's value. The library's own magnet modes are not used: they snap to
 * any series on the price scale, so to a moving average too. After each pointer move over a bar the crosshair is
 * set on that bar's price, read from the series' own drawn bar, so it is right in percent mode too; over another pane
 * (volume, an indicator) it stays free. Setting the crosshair this way raises no move event of its own. The chart is the
 * library's own object, typed here by the few calls this hook makes, so it knows no screen (garden/no-effect-in-product).
 */
import { useEffect } from 'react';

export interface SnapParam {
  time?: unknown;
  point?: { y: number };
  paneIndex?: number;
  seriesData?: Map<unknown, unknown>;
}

export interface SnapHost {
  chart: {
    subscribeCrosshairMove(handler: (param: SnapParam) => void): void;
    unsubscribeCrosshairMove(handler: (param: SnapParam) => void): void;
    setCrosshairPosition(price: number, time: unknown, series: unknown): void;
  };
  main: { priceToCoordinate(price: number): number | null };
}

const BAR_PRICES = ['open', 'high', 'low', 'close'] as const;
type BarPrice = (typeof BAR_PRICES)[number] | 'value';
export type SnapPrice = BarPrice | 'ohlc';

/** The bar's price drawn nearest the pointer. */
function nearest(main: SnapHost['main'], bar: Partial<Record<BarPrice, number>>, y: number): number | undefined {
  let best: number | undefined;
  let gap = Infinity;
  for (const name of BAR_PRICES) {
    const price = bar[name];
    const at = price === undefined ? null : main.priceToCoordinate(price);
    if (at === null || Math.abs(at - y) >= gap) continue;
    best = price;
    gap = Math.abs(at - y);
  }
  return best;
}

/** While `target` is set, the crosshair sits on that price of the bar under the pointer. */
export function useCrosshairSnap(host: SnapHost | null, target: SnapPrice | null): void {
  useEffect(() => {
    if (!host || !target) return;
    const onMove = (param: SnapParam) => {
      if (param.time === undefined || (param.paneIndex ?? 0) !== 0) return;
      const bar = param.seriesData?.get(host.main) as Partial<Record<BarPrice, number>> | undefined;
      if (!bar) return;
      const price = target === 'ohlc' ? param.point && nearest(host.main, bar, param.point.y) : bar[target];
      if (typeof price === 'number') host.chart.setCrosshairPosition(price, param.time, host.main);
    };
    host.chart.subscribeCrosshairMove(onMove);
    return () => host.chart.unsubscribeCrosshairMove(onMove);
  }, [host, target]);
}
