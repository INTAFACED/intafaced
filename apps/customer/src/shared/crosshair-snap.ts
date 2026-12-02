/**
 * Snaps a Lightweight Charts crosshair to one price of the bar under the pointer (its open, high or low), which the
 * library's own magnet modes don't offer (they snap to the close, or to the nearest of the four). After each pointer
 * move over a bar the crosshair is set on that bar's price, read from the series' own drawn bar, so it is right in
 * percent mode too. Setting the crosshair this way raises no move event of its own. The chart is the library's own
 * object, typed here by the few calls this hook makes, so it knows no screen (garden/no-effect-in-product).
 */
import { useEffect } from 'react';

export interface SnapParam {
  time?: unknown;
  seriesData?: Map<unknown, unknown>;
}

export interface SnapHost {
  chart: {
    subscribeCrosshairMove(handler: (param: SnapParam) => void): void;
    unsubscribeCrosshairMove(handler: (param: SnapParam) => void): void;
    setCrosshairPosition(price: number, time: unknown, series: unknown): void;
  };
  main: unknown;
}

export type SnapPrice = 'open' | 'high' | 'low';

/** While `target` is set, the crosshair sits on that price of the bar under the pointer. */
export function useCrosshairSnap(host: SnapHost | null, target: SnapPrice | null): void {
  useEffect(() => {
    if (!host || !target) return;
    const onMove = (param: SnapParam) => {
      if (param.time === undefined) return;
      const bar = param.seriesData?.get(host.main) as Partial<Record<SnapPrice, number>> | undefined;
      const price = bar?.[target];
      if (typeof price === 'number') host.chart.setCrosshairPosition(price, param.time, host.main);
    };
    host.chart.subscribeCrosshairMove(onMove);
    return () => host.chart.unsubscribeCrosshairMove(onMove);
  }, [host, target]);
}
