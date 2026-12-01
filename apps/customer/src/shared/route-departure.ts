import { useLayoutEffect, useRef, type RefObject } from 'react';
import { subscribeRoute } from './route-watch';

/**
 * A room's hold on the address it was opened at (route-watch.ts): `onDepart` runs the moment the address moves (a
 * push, a replace, back or forward, a hash), and `onGone` when the room leaves the screen. The ref it returns is true
 * from the room's first render until it goes, so a reply that lands later can tell it is no longer wanted. The latest
 * callbacks run. A room calls this instead of writing its own effect (garden/no-effect-in-product).
 */
export function useRouteDeparture(onDepart: () => void, onGone: () => void): RefObject<boolean> {
  const shown = useRef(true);
  const latest = useRef({ onDepart, onGone });
  latest.current = { onDepart, onGone };
  useLayoutEffect(() => {
    shown.current = true;
    const release = subscribeRoute(() => latest.current.onDepart());
    return () => {
      shown.current = false;
      release();
      latest.current.onGone();
    };
  }, []);
  return shown;
}
