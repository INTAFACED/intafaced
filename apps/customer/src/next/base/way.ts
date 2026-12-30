import { useLayoutEffect } from 'react';
import { restHidden, wake } from './rest';

/** Whether the way from one product to the other is still being drawn. Whoever starts something that counts its own time waits for it. */
export const way: {
  runs: boolean;
  /** Called in the very moment in which one took the place of the other. */ settled: (() => void) | null;
} = {
  runs: false,
  settled: null,
};
/** Stands before both products, so that it is asked first: `is` has changed, and nothing has measured the page since. */
export function Settled({ is }: { is: string }): null {
  useLayoutEffect(() => {
    wake(is);
    way.settled?.();
    // Whatever doesn't stay over the other one for a moment rests at once.
    restHidden();
  }, [is]);
  return null;
}
