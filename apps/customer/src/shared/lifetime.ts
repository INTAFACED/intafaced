/**
 * A room's time on screen (garden/no-effect-in-product): a ref that is true from the room's first render until it leaves
 * the screen, and `onLeave` run as it leaves, for what the room lets go then (a request in flight, a review it held). A
 * reply that lands after the room has gone reads the ref and drops itself. True again if React puts the room back
 * (development's double mount). Knows no screen.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

export function useLifetime(onLeave?: () => void): RefObject<boolean> {
  const alive = useRef(true);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      leave.current?.();
    };
  }, []);
  return alive;
}
