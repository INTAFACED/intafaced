import { useEffect, useRef } from 'react';
import { useRestart } from './chart-binding';

export interface MovingChart<P, R> {
  subscribeCrosshairMove(handler: (param: P) => void): void;
  unsubscribeCrosshairMove(handler: (param: P) => void): void;
  timeScale(): {
    subscribeVisibleTimeRangeChange(handler: (range: R | null) => void): void;
    unsubscribeVisibleTimeRangeChange(handler: (range: R | null) => void): void;
  };
}

export interface ChartMoves<P, R> {
  onCrosshair?: (index: number, param: P) => void;
  onRange?: (index: number, range: R | null) => void;
}

export function useChartMoves<P, R>(charts: readonly (MovingChart<P, R> | null)[], handlers: ChartMoves<P, R>): void {
  const latest = useRef({ charts, handlers });
  latest.current = { charts, handlers };
  const restart = useRestart(charts);
  useEffect(() => {
    const { charts: live, handlers: given } = latest.current;
    const crosshair = given.onCrosshair !== undefined;
    const range = given.onRange !== undefined;
    const off: Array<() => void> = [];
    live.forEach((chart, index) => {
      if (!chart) return;
      const onMove = (param: P) => latest.current.handlers.onCrosshair?.(index, param);
      const onRange = (next: R | null) => latest.current.handlers.onRange?.(index, next);
      if (crosshair) chart.subscribeCrosshairMove(onMove);
      if (range) chart.timeScale().subscribeVisibleTimeRangeChange(onRange);
      off.push(() => {
        if (crosshair) chart.unsubscribeCrosshairMove(onMove);
        if (range) chart.timeScale().unsubscribeVisibleTimeRangeChange(onRange);
      });
    });
    return () => off.forEach((leave) => leave());
  }, [restart]);
}
