import { useEffect } from 'react';

interface SnapParam {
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

/** The price the crosshair is drawn at under this pointer, or null when it doesn't snap there. */
export function snappedPrice(main: SnapHost['main'], param: SnapParam, target: SnapPrice | null): number | null {
  if (!target || param.time === undefined || (param.paneIndex ?? 0) !== 0) return null;
  const bar = param.seriesData?.get(main) as Partial<Record<BarPrice, number>> | undefined;
  if (!bar) return null;
  const price = target === 'ohlc' ? param.point && nearest(main, bar, param.point.y) : bar[target];
  return typeof price === 'number' ? price : null;
}

export function useCrosshairSnap(host: SnapHost | null, target: SnapPrice | null): void {
  useEffect(() => {
    if (!host || !target) return;
    const onMove = (param: SnapParam) => {
      const price = snappedPrice(host.main, param, target);
      if (price !== null) host.chart.setCrosshairPosition(price, param.time, host.main);
    };
    host.chart.subscribeCrosshairMove(onMove);
    return () => host.chart.unsubscribeCrosshairMove(onMove);
  }, [host, target]);
}
