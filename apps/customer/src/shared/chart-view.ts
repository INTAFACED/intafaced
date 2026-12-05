/**
 * Where a Lightweight Charts chart's view stands, told on every pan and zoom and again whenever `scene` (what the chart
 * draws) changes. The chart is the library's own object, typed here by the few calls this hook makes, so it knows no
 * screen (garden/no-effect-in-product). `onRange` is read when it runs, so a room passes a fresh closure.
 */
import { useEffect, useRef } from 'react';
import type { LogicalRange, StageTimeScale } from './chart-stage';

export type ViewChart = {
  timeScale(): Pick<
    StageTimeScale,
    'getVisibleLogicalRange' | 'subscribeVisibleLogicalRangeChange' | 'unsubscribeVisibleLogicalRangeChange'
  >;
};

export function useVisibleRange(chart: ViewChart | null, scene: unknown, onRange: (range: LogicalRange) => void): void {
  const latest = useRef(onRange);
  latest.current = onRange;
  useEffect(() => {
    if (!chart) return;
    const tell = (range: LogicalRange | null) => {
      if (range) latest.current(range);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(tell);
    return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(tell);
  }, [chart]);
  useEffect(() => {
    const range = chart?.timeScale().getVisibleLogicalRange();
    if (range) latest.current(range);
  }, [chart, scene]);
}
