/** How far a sentence that is being typed bends the line of "what if". It flows there and back; `lean` is asked while the picture is drawn. */
import { useEffect, useRef, useState } from 'react';
import { REACH } from '../sheet/moment.ts';

const MS = 420,
  N = 41;
export function useLean(bend: ((move: number) => number) | null): { lean(i: number): number; turn: number } {
  const at = useRef<{ from: number[]; to: number[]; at: number }>({ from: [], to: [], at: 0 }),
    [turn, spin] = useState(0);
  const lean = (i: number): number => {
    const l = at.current,
      e = 1 - (1 - Math.min(1, (performance.now() - l.at) / MS)) ** 3;
    return (l.from[i] ?? 0) + ((l.to[i] ?? 0) - (l.from[i] ?? 0)) * e;
  };
  useEffect(() => {
    const to = Array.from({ length: N }, (_, i) => (bend ? bend(-REACH + (i / (N - 1)) * 2 * REACH) : 0)),
      from = to.map((_, i) => lean(i));
    if (!bend && from.every((x) => Math.abs(x) < 0.01)) return;
    at.current = { from, to, at: performance.now() };
    let run = 0;
    const go = (): void => {
      spin((n) => n + 1);
      if (performance.now() - at.current.at < MS + 20) run = requestAnimationFrame(go);
    };
    run = requestAnimationFrame(go);
    return () => cancelAnimationFrame(run);
  }, [bend]);
  return { lean, turn };
}
