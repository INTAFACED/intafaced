/**
 * A part a room draws on a Lightweight Charts chart and keeps across draws: a series of its own, a set of study series and
 * their panes, price lines, a readback put on the chart's element (garden/no-effect-in-product). The chart is the
 * library's own object, typed by the caller, so this hook knows no screen.
 *
 * `draw` is handed the host (null once the chart is gone) and what it drew last time, and returns what is drawn now: it
 * fills what is there in place, or takes it off and draws it again, so a poll never removes a pane the person sized. It
 * runs after the commit that first shows the room and again whenever the host or `scene` changes (`scene` is memoised
 * by the room: what the part reads). `erase` takes off what is drawn when the room goes. Both are read when they run, so
 * a room passes fresh closures.
 */
import { useEffect, useRef, type RefObject } from 'react';

export interface ChartPart<H, P> {
  draw: (host: H | null, before: P | null) => P | null;
  erase: (drawn: P) => void;
}

/** Keeps `part` drawn on `host`; the ref holds what is drawn now, for a room that reads it between draws. */
export function useChartPart<H, P>(host: H | null, scene: unknown, part: ChartPart<H, P>): RefObject<P | null> {
  const latest = useRef(part);
  latest.current = part;
  const drawn = useRef<P | null>(null);
  useEffect(() => {
    drawn.current = latest.current.draw(host, drawn.current);
  }, [host, scene]);
  useEffect(
    () => () => {
      if (drawn.current !== null) latest.current.erase(drawn.current);
      drawn.current = null;
    },
    [],
  );
  return drawn;
}
