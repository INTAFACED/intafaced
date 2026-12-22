import { useRef, useState } from 'react';
import { share } from '../../../../shared/same-answer';

export function useSteady<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  const latest = useRef(run);
  latest.current = run;
  const [steady] = useState(
    () =>
      (...args: A) =>
        latest.current(...args),
  );
  return steady;
}

export function useFurthestBack(run: (time: number) => Promise<unknown>): (time: number) => void {
  const now = useSteady(run);
  const wanted = useRef<number | null>(null);
  return useSteady((time: number) => {
    const asked = wanted.current;
    wanted.current = Math.min(time, asked ?? time);
    if (asked !== null) return;
    queueMicrotask(() => {
      const furthest = wanted.current ?? time;
      wanted.current = null;
      void now(furthest);
    });
  });
}

export function useSame<T>(value: T): T {
  const held = useRef(value);
  held.current = share(held.current, value) as T;
  return held.current;
}
