/**
 * The pointer's crosshair and the dates in view on one or more Lightweight Charts charts, told to the room
 * (garden/no-effect-in-product): each chart's crosshair moves reach `onCrosshair` and its visible time range changes reach
 * `onRange`, with the chart's index. The charts are the library's own objects, typed here by the few calls this hook
 * makes, so it knows no screen. The handlers are read when an event comes, so a room passes fresh closures; the charts
 * are subscribed again only when one arrives, goes or is replaced. A handler not given is not subscribed.
 */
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

/** Subscribes every chart in `charts` that is there (null: not yet, or gone) to the given handlers. */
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
