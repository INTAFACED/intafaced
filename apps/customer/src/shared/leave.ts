/**
 * Work a room lets go of as it leaves the screen (garden/no-effect-in-product): a request still on the wire aborted, a
 * form's private fields emptied. `onLeave` (its latest version) runs in the layout phase of the unmount, while the room's
 * element refs still point at its elements. Knows no screen.
 */
import { useLayoutEffect, useRef } from 'react';

export function useLeave(onLeave: () => void): void {
  const latest = useRef(onLeave);
  latest.current = onLeave;
  useLayoutEffect(() => () => latest.current(), []);
}
