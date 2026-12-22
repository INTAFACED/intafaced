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

export function useInTurn<A extends unknown[]>(run: (...args: A) => Promise<unknown>): (...args: A) => void {
  const now = useSteady(run);
  const before = useRef<Promise<unknown>>(Promise.resolve());
  return useSteady((...args: A) => {
    before.current = before.current.then(() => now(...args));
  });
}

export function useSame<T>(value: T): T {
  const held = useRef(value);
  held.current = share(held.current, value) as T;
  return held.current;
}
