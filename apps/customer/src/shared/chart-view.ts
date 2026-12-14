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
