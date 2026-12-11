import { useLayoutEffect, useRef, type RefObject } from 'react';

export function useCommitted<T>(value: T): RefObject<T> {
  const committed = useRef(value);
  useLayoutEffect(() => {
    committed.current = value;
  });
  return committed;
}
