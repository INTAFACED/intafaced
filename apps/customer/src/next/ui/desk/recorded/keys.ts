import { useEffect, useRef } from 'react';

/**
 * Whoever uses the keyboard goes on from the question, and a screen reader says it: the panel takes the focus each time it says something new
 * (`says`), but only where nobody has it, so nothing is taken from somebody who is typing.
 */
export function useKeysHere(says: string) {
  const here = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) here.current?.focus({ preventScroll: true });
  }, [says]);
  return here;
}
