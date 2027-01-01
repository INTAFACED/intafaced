/** The code as a till reads it: black on white, each bar a whole number of the screen's own points. */
import { useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { code128 } from '@intafaced/rail-kit';

/** White on both sides, as the standard asks for, or a till finds no beginning. */
const QUIET = 10;
/** Narrower than this, in points of the page, a till at arm's length guesses. Then the code stands along the phone. */
const LEAST = 2;
/** "SIM12345…" as somebody types it in: in fours. */
export const inFours = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1 ');

/** `turns`: it may stand along the screen where that makes the bars wide enough. */
export function Barcode({ code, turns = false }: { code: string; turns?: boolean }): JSX.Element {
  const bars = useMemo(() => code128(code), [code]),
    at = useRef<HTMLDivElement>(null),
    [size, set] = useState({ wide: 0, high: 0 });
  useLayoutEffect(() => {
    const el = at.current!,
      read = (): void => set({ wide: el.clientWidth, high: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  if (bars === null)
    return (
      <div ref={at} className="ps-bars none">
        <p>No bars for this code. Read the number out at the till.</p>
      </div>
    );
  const all = bars.length + 2 * QUIET,
    points = globalThis.devicePixelRatio || 1,
    each = (room: number): number => Math.max(1, Math.floor((room * points) / all)) / points,
    along = turns && each(size.wide) < LEAST && size.high > size.wide,
    one = each(along ? size.high : size.wide),
    runs = [...bars.matchAll(/1+/g)].map((run) => ({ x: run.index + QUIET, wide: run[0].length }));
  return (
    <div ref={at} className={`ps-bars${along ? ' along' : ''}`}>
      <svg
        role="img"
        aria-label="Barcode for the till"
        viewBox={`0 0 ${all} 1`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        style={{ width: all * one, ...(along ? { height: Math.min(size.wide * 0.6, 220) } : {}) }}
      >
        <path d={runs.map(({ x, wide }) => `M${x} 0h${wide}v1h-${wide}z`).join('')} />
      </svg>
    </div>
  );
}
