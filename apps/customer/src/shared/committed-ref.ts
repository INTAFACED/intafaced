import { useEffect, type RefObject } from 'react';

export function useCommittedRef<T>(ref: RefObject<T | null>, value: T): void {
  useEffect(() => {
    ref.current = value;
  });
  useEffect(
    () => () => {
      ref.current = null;
    },
    [ref],
  );
}
