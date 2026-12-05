import { useEffect, type RefObject } from 'react';

/**
 * Writes `value` into `ref` after every committed render, and `null` once the part has gone: a parent that owns the
 * focus forwards keys to the open panel's handler through it (garden/no-effect-in-product).
 */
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
