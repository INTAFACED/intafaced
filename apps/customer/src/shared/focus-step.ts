/**
 * Keyboard focus moved to a step as it opens (garden/no-effect-in-product): after the first render and after each render
 * in which any of `steps` changed, focus goes to what `target` returns then (nothing when it returns nothing). A form's
 * first field when its step opens, a heading when a panel or an answer appears. Knows no screen.
 */
import { useEffect, useRef } from 'react';

export function useFocusStep(steps: readonly unknown[], target: () => HTMLElement | null | undefined): void {
  const latest = useRef(target);
  latest.current = target;
  useEffect(
    () => {
      latest.current()?.focus();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each call site passes a list of fixed length
    steps,
  );
}
