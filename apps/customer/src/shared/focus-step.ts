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
