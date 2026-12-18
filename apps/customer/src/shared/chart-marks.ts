import { useEffect, useRef } from 'react';
import { boxColours } from './box-colours';

interface LineHandle {
  setData(data: unknown[]): void;
}

export interface MarksHost {
  lib: {
    LineSeries: unknown;
    createSeriesMarkers(series: unknown, markers: unknown[]): { setMarkers(markers: unknown[]): void };
  };
  chart: {
    addSeries(definition: unknown, options?: Record<string, unknown>): LineHandle;
    removeSeries(series: LineHandle): void;
  };
  main: unknown;
  element: Element;
}

export interface SeriesMark {
  time: number;
  position: 'aboveBar' | 'belowBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle';
  token: string;
  text: string;
}

export interface SteppedLine {
  token: string;
  points: readonly { time: number; value: number }[];
}

export function useSeriesMarks(host: MarksHost | null, marks: readonly SeriesMark[], line: SteppedLine | null, key: string): void {
  const latest = useRef({ marks, line });
  latest.current = { marks, line };
  useEffect(() => {
    if (!host) return;
    const colour = boxColours(host.element);
    const now = latest.current;
    const drawn = host.lib.createSeriesMarkers(
      host.main,
      now.marks.map((m) => ({ time: m.time, position: m.position, shape: m.shape, color: colour(m.token), text: m.text })),
    );
    let series: LineHandle | null = null;
    if (now.line && now.line.points.length > 0) {
      series = host.chart.addSeries(host.lib.LineSeries, {
        color: colour(now.line.token),
        lineWidth: 2,
        lineStyle: 2,
        lineType: 1,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerVisible: false,
      });
      series.setData(now.line.points.map((p) => ({ time: p.time, value: p.value })));
    }
    return () => {
      drawn.setMarkers([]);
      if (series) host.chart.removeSeries(series);
    };
  }, [host, key]);
}
