import { useEffect, useRef, type RefObject } from 'react';

function useLatest<T>(value: T): RefObject<T> {
  const latest = useRef(value);
  latest.current = value;
  return latest;
}

export function useWhenSet<T>(value: T | null, callback: (value: T) => void): void {
  const latest = useLatest(callback);
  useEffect(() => {
    if (value !== null) latest.current(value);
  }, [value, latest]);
}
