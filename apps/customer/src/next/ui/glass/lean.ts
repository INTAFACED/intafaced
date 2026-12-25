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
    if (!bend && from.every((x) => Math.abs(x) < 0.01)) {
      at.current = { from: to, to, at: 0 };
      return;
    }
    const prev = at.current,
      now = performance.now();
    const peak = Math.max(1, ...to.map(Math.abs), ...prev.to.map(Math.abs)),
      eps = Math.max(0.05, peak * 0.005);
    const sameTarget = prev.to.length === N && to.every((v, i) => Math.abs(v - prev.to[i]!) < eps);
    if (sameTarget) {
      // Already settled on the same curve: avoid restarting a 60Hz animation on quote-only closure churn.
      if (now - prev.at >= MS + 20) {
        at.current = { from: to, to, at: prev.at };
        return;
      }
      // Mid-animation toward the same target: finish the remaining frames without resetting the easing clock.
      at.current = { from: prev.from, to, at: prev.at };
    } else {
      at.current = { from, to, at: now };
    }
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
