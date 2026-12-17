import { useEffect, useRef } from 'react';

export function useFocusStep(steps: readonly unknown[], target: () => HTMLElement | null | undefined): void {
  const latest = useRef(target);
  latest.current = target;
  const focused = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    const last = focused.current;
    if (last && last.length === steps.length && last.every((step, i) => Object.is(step, steps[i]))) return;
    focused.current = steps;
    latest.current()?.focus();
  });
}
