/**
 * Charts that follow each other: a pointer over one puts the crosshair at the same time on the others, and a pan or zoom on
 * one moves the others to the same dates. Each chart names its group and which of the two it follows; a chart follows
 * another only when both are in the same group and both have that part on, so a chart with the part off neither leads nor
 * follows. The charts are the library's own objects, typed here by the few calls this hook makes, so it knows no screen
 * (garden/no-effect-in-product).
 *
 * What each chart was last told is marked on its element, for a check to read: `data-crosshair` (the time under the
 * pointer, in epoch seconds, or empty) and `data-range` (the dates in view, `from-to` in epoch seconds).
 */
import { useEffect, useRef } from 'react';

type CrosshairMove = { time?: number; point?: { x: number; y: number } };
type TimeRange = { from: number; to: number };

export interface SyncChartHost {
  chart: {
    subscribeCrosshairMove(handler: (param: CrosshairMove) => void): void;
    unsubscribeCrosshairMove(handler: (param: CrosshairMove) => void): void;
    setCrosshairPosition(price: number, time: number, series: never): void;
    clearCrosshairPosition(): void;
    timeScale(): {
      setVisibleRange(range: TimeRange): void;
      subscribeVisibleTimeRangeChange(handler: (range: TimeRange | null) => void): void;
      unsubscribeVisibleTimeRangeChange(handler: (range: TimeRange | null) => void): void;
    };
  };
  main: { coordinateToPrice(y: number): number | null };
  element: HTMLElement;
}

export interface SyncedChart {
  id: string;
  host: SyncChartHost | null;
  /** The group the chart is in; null, it follows nothing and leads nothing. */
  group: string | null;
  crosshair: boolean;
  range: boolean;
}

/** The charts that follow `from` for one part: the others in its group with the part on, when it has the part on too. */
export function syncFollowers(charts: readonly SyncedChart[], from: string, part: 'crosshair' | 'range'): SyncedChart[] {
  const leader = charts.find((one) => one.id === from);
  if (!leader || leader.group === null || !leader[part]) return [];
  return charts.filter((one) => one.id !== from && one.group === leader.group && one[part]);
}

const hostNumbers = new WeakMap<object, number>();
let nextHost = 1;
const numberOf = (host: object | null) => {
  if (!host) return 0;
  const known = hostNumbers.get(host);
  if (known !== undefined) return known;
  hostNumbers.set(host, nextHost);
  nextHost += 1;
  return nextHost - 1;
};

export function useSyncedCharts(charts: readonly SyncedChart[]): void {
  // Subscribed again only when a chart, its host, its group or a switch changes; never on every draw.
  const key = charts.map((one) => `${one.id}:${numberOf(one.host)}:${one.group ?? ''}:${one.crosshair}:${one.range}`).join('|');
  // Read when the key changes, so the charts read are the ones the key names.
  const latest = useRef(charts);
  latest.current = charts;
  useEffect(() => {
    const charts = latest.current;
    let syncing = false;
    const off: Array<() => void> = [];
    for (const one of charts) {
      const host = one.host;
      if (!host) continue;
      const onMove = (param: CrosshairMove) => {
        host.element.dataset.crosshair = param.time === undefined ? '' : String(param.time);
        if (syncing) return;
        syncing = true;
        try {
          for (const other of syncFollowers(charts, one.id, 'crosshair')) {
            if (!other.host) continue;
            if (param.time === undefined || !param.point) other.host.chart.clearCrosshairPosition();
            else {
              // No price at this height on that chart: it takes no crosshair, never a price made up.
              const price = other.host.main.coordinateToPrice(param.point.y);
              if (price !== null) other.host.chart.setCrosshairPosition(price, param.time, other.host.main as never);
            }
            other.host.element.dataset.crosshair = param.time === undefined ? '' : String(param.time);
          }
        } finally {
          syncing = false;
        }
      };
      const onRange = (range: TimeRange | null) => {
        if (!range) return;
        host.element.dataset.range = `${range.from}-${range.to}`;
        if (syncing) return;
        syncing = true;
        try {
          for (const other of syncFollowers(charts, one.id, 'range')) other.host?.chart.timeScale().setVisibleRange(range);
        } finally {
          syncing = false;
        }
      };
      host.chart.subscribeCrosshairMove(onMove);
      host.chart.timeScale().subscribeVisibleTimeRangeChange(onRange);
      off.push(() => {
        host.chart.unsubscribeCrosshairMove(onMove);
        host.chart.timeScale().unsubscribeVisibleTimeRangeChange(onRange);
      });
    }
    return () => off.forEach((leave) => leave());
  }, [key]);
}
