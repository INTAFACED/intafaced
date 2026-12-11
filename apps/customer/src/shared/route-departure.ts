import { useLayoutEffect, useRef, type RefObject } from 'react';
import { subscribeRoute } from './route-watch';

export function useRouteDeparture(onDeparture: () => void, onLeave?: () => void): RefObject<boolean> {
  const shown = useRef(true);
  const latest = useRef({ onDeparture, onLeave });
  latest.current = { onDeparture, onLeave };
  useLayoutEffect(() => {
    shown.current = true;
    const release = subscribeRoute(() => latest.current.onDeparture());
    return () => {
      shown.current = false;
      latest.current.onLeave?.();
      release();
    };
  }, []);
  return shown;
}
