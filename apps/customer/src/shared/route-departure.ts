/**
 * The address leaving the page a room captured (route-watch), kept in step with a room that holds private answers for
 * one route (garden/no-effect-in-product): from the room's first layout, before paint, `onDeparture` runs at every URL
 * departure, A→B→A in one batch included; `onLeave` runs once when the room goes, before the watch is released. Both
 * callbacks are read fresh each time, so a room passes new closures every render.
 */
import { useLayoutEffect, useRef } from 'react';
import { subscribeRoute } from './route-watch';

export function useRouteDeparture(onDeparture: () => void, onLeave?: () => void): void {
  const latest = useRef({ onDeparture, onLeave });
  latest.current = { onDeparture, onLeave };
  useLayoutEffect(() => {
    const release = subscribeRoute(() => latest.current.onDeparture());
    return () => {
      latest.current.onLeave?.();
      release();
    };
  }, []);
}
