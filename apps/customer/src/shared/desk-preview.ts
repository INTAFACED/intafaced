import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';

/** The market ⌘K shows on the desk's chart while a person steps through its rows. It is only shown: nothing on the desk follows it. */
let shown: string | null = null;
let last: string | null = null;
const listeners = new Set<() => void>();
const charts = new Set<HTMLElement>();

function show(symbol: string | null): void {
  if (symbol === shown) return;
  shown = symbol;
  last = symbol ?? last;
  for (const listener of listeners) listener();
}

const watch = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const usePreviewedMarket = (): string | null =>
  useSyncExternalStore(
    watch,
    () => shown,
    () => null,
  );

/** The market that was looked at most lately, also once the window has gone. */
export const lastPreviewed = (): string | null => last;

/** Shows a market until another one is named, and gives the chart back when the window goes. */
export function usePreviewOnDesk(symbol: string | null): void {
  useLayoutEffect(() => show(symbol), [symbol]);
  useLayoutEffect(() => () => show(null), []);
}

/** The place of the chart that ⌘K changes. */
export function placeOfDeskChart(place: HTMLElement | null): (() => void) | undefined {
  if (!place) return undefined;
  charts.add(place);
  return () => void charts.delete(place);
}

export const deskChart = (): HTMLElement | null => [...charts].at(-1) ?? null;

const GAP = 4;
/** The newest candles and the prices beside them stand at the chart's end, so covering that part counts for more. */
const NEWEST = 1 / 3;
const NEWEST_COUNTS = 3;

function covered(left: number, top: number, width: number, height: number, chart: DOMRect): number {
  const down = Math.max(0, Math.min(top + height, chart.bottom) - Math.max(top, chart.top));
  const across = (from: number, to: number) => Math.max(0, Math.min(left + width, to) - Math.max(left, from));
  const newest = chart.right - chart.width * NEWEST;
  return down * (across(chart.left, newest) + NEWEST_COUNTS * across(newest, chart.right));
}

/** The window as it is, standing where it leaves the most of the desk's chart in sight. */
export function useBesideChart(on: boolean, box: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (!on) return;
    const stand = () => {
      const chart = deskChart()?.getBoundingClientRect();
      const dialog = box.current;
      if (!chart?.width || !dialog) return;
      const { offsetWidth: width, offsetHeight: height, style } = dialog;
      const most = { left: innerWidth - width - GAP, top: innerHeight - height - GAP };
      const within = (at: number, last: number) => Math.max(GAP, Math.min(at, last));
      const places = [chart.right + GAP, chart.left - GAP - width, chart.left, GAP].flatMap((left) =>
        [chart.top, chart.bottom + GAP].map((top) => ({ left: within(left, most.left), top: within(top, most.top) })),
      );
      const cost = (at: { left: number; top: number }) => covered(at.left, at.top, width, height, chart);
      const best = places.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      Object.assign(style, { position: 'fixed', left: `${best.left}px`, top: `${best.top}px` });
    };
    stand();
    window.addEventListener('resize', stand);
    return () => window.removeEventListener('resize', stand);
  }, [on, box]);
}
