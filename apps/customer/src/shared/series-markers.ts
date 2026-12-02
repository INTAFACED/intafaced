/**
 * The markers on one Lightweight Charts series kept in step with a room (garden/no-effect-in-product): the library's
 * markers object is made on the series the first time and given the new markers each time `restart` changes; a new
 * series gets its own. The library and series are the caller's, typed here by the one call this hook makes, so it knows
 * no screen. `markers` is read when they are set, so it may read the chart's box (its colours) then.
 */
import { useEffect, useRef, type RefObject } from 'react';

export interface MarkersEngine<S, M> {
  createSeriesMarkers(series: S, markers: M[]): { setMarkers(markers: M[]): void };
}

/** Sets `markers()` on the series behind `series` whenever `restart` changes, once the engine and series are there. */
export function useSeriesMarkers<S, M>(
  engine: RefObject<MarkersEngine<S, M> | null>,
  series: RefObject<S | null>,
  markers: () => M[],
  restart: number,
): void {
  const latest = useRef(markers);
  latest.current = markers;
  const made = useRef<{ series: S; markers: { setMarkers(markers: M[]): void } } | null>(null);
  useEffect(() => {
    const on = series.current;
    const lib = engine.current;
    if (!on || !lib) return;
    const next = latest.current();
    if (made.current && made.current.series === on) made.current.markers.setMarkers(next);
    else made.current = { series: on, markers: lib.createSeriesMarkers(on, next) };
  }, [engine, series, restart]);
}
