// The small lines of watchlist and account, and what measures a box.
import { useId, useInsertionEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import type { Candle, Live, MarketId, Point, Step } from '../../../plug';
import { opensAhead } from '../../../../data/page-away';
import { whenLaidOut } from '../../../base/rest';
import { nextFrame } from '../../../base/windows';
import { useFeed, usePlug, val } from '../core';

/** How large something was the last time, kept by whoever stays: what stands in its place next begins with it. */
export type Stood = RefObject<{ w: number; h: number } | null>;
/**
 * `mark` goes on the element whose size it is, where a desk behind Home should know it before somebody comes: it has no refs yet. `stood`: another
 * one stood here a moment ago, so it begins at that size. Asked at once, the browser lays out the whole desk in the middle of a change of market, and all of
 * it is drawn twice. The observer corrects it with the first picture where it did change.
 */
export function useBox<T extends Element>(
  ref: RefObject<T | null>,
  initial: { w: number; h: number } = { w: 0, h: 0 },
  first: 'immediate' | 'laid out' = 'immediate',
  stood?: Stood,
) {
  const [before] = useState(() => stood?.current ?? null),
    [box, set] = useState(before ?? initial),
    id = useId(),
    mark = useMemo(() => ({ 'data-size-of': id }), [id]);
  useInsertionEffect(
    () =>
      whenLaidOut((room) => () => {
        const el = ref.current ? null : room.querySelector(`[data-size-of="${id}"]`);
        if (el) set({ w: el.clientWidth, h: el.clientHeight });
      }),
    [ref, id],
  );
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const put = (w: number, h: number) => set((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    // A child can mount before its enclosing boxes have their final size.
    if (first === 'immediate' && !before) put(el.clientWidth, el.clientHeight);
    const observer = new ResizeObserver((entries) => {
      const r = entries[0]!.contentRect;
      put(Math.round(r.width), Math.round(r.height));
    });
    observer.observe(el);
    // Before somebody sees the page no observer reports.
    const ahead = opensAhead() ? nextFrame(() => put(el.clientWidth, el.clientHeight)) : undefined;
    return () => {
      ahead?.();
      observer.disconnect();
    };
  }, [ref, first, before]);
  useLayoutEffect(() => {
    if (stood && box.w && box.h) stood.current = box;
  }, [stood, box]);
  return { ...box, mark };
}

export function useBars(id: MarketId, step: Step) {
  const plug = usePlug();
  const source = useMemo(() => plug.candles(id, step), [plug, id, step]);
  return [useFeed(source), source] as const;
}

const NONE_KEPT = { is: 'known', value: {}, at: 0 } as const;
/** Where nobody keeps the last day of every market. */
export const NO_DAYS: Live<Readonly<Record<MarketId, readonly Candle[]>>> = { read: () => NONE_KEPT, watch: () => () => {} };
/** The replay has only the minutes leading up to the decision. An hourly bucket would collapse them into one point. */
export function useTrendBars(id: MarketId, kept: readonly Candle[] | undefined, live: boolean): readonly Candle[] | undefined {
  const plug = usePlug(),
    replay = plug.replayAt !== undefined,
    source = useMemo(() => plug.candles(id, replay ? '1m' : '1h'), [plug, id, replay]),
    quiet = useMemo(() => ({ read: source.read, watch: () => () => {} }), [source]);
  const own = val(useFeed(live ? source : quiet));
  return (!replay && kept?.length ? kept : own)?.slice(-24);
}

/** A small line beside a day's change wears that change's colour: green next to a red figure reads as a mistake. */
export const trendInk = (change: string | null | undefined) =>
  change == null ? undefined : Number(change) < 0 ? 'var(--down)' : 'var(--up)';
export function Spark({
  points,
  fill = false,
  marker = false,
  color,
}: {
  points: readonly (Candle | Point)[];
  fill?: boolean;
  marker?: boolean;
  color?: string;
}) {
  const key = useId();
  const v = points.map((p) => ('v' in p && !('c' in p) ? p.v : p.c));
  if (!v.length) return <span className="muted">Unknown</span>;
  const hi = Math.max(...v),
    lo = Math.min(...v);
  const ys = v.map((n) => (hi === lo ? 50 : 92 - (84 * (n - lo)) / (hi - lo)));
  const path = ys.map((n, i) => (i ? 'L' : 'M') + ((i * 100) / Math.max(1, ys.length - 1)).toFixed(3) + ' ' + n.toFixed(2)).join('');
  const ink = color ?? (v[0]! <= v[v.length - 1]! ? 'var(--up)' : 'var(--down)');
  return (
    <svg
      className="spark"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-label={v.length < 2 ? 'Single observation' : v[0]! <= v[v.length - 1]! ? 'Rising trend' : 'Falling trend'}
      style={{ color: ink }}
    >
      {fill && (
        <>
          <defs>
            <linearGradient id={key} x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".2" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={path + 'V100H0Z'} fill={'url(#' + key + ')'} />
        </>
      )}
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        vectorEffect="non-scaling-stroke"
        strokeWidth={marker ? 1.65 : 1.15}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {(marker || v.length === 1) && (
        <path
          d={'M' + (v.length === 1 ? 0 : 100) + ' ' + ys.at(-1) + 'h.001'}
          vectorEffect="non-scaling-stroke"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="6"
        />
      )}
    </svg>
  );
}
