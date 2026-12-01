import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * A ref that is true from the room's first render until it leaves the screen, and true again if React shows it again:
 * the room still being there, for a reply or a check that may land after it has gone. Unlike `useMounted`
 * (outside.ts), it is already true while the first render runs, so a check made during that render counts the room as
 * present. A room reads this instead of writing its own effect (garden/no-effect-in-product).
 */
export function useStillShown(): RefObject<boolean> {
  const shown = useRef(true);
  useLayoutEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return shown;
}
