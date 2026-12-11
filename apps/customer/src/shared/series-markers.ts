import { useEffect, useRef, type RefObject } from 'react';

export interface MarkersEngine<S, M> {
  createSeriesMarkers(series: S, markers: M[]): { setMarkers(markers: M[]): void };
}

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
