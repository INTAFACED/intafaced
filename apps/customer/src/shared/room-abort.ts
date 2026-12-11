/**
 * An abort controller that lives as long as the room (garden/no-effect-in-product): made when the room is first on
 * screen and aborted when it goes, so a call the room started is cancelled with it and an answer that lands after it has
 * gone is dropped. `current` is null before the room is first on screen; a caller treats that as gone.
 */
import { useEffect, useRef, type RefObject } from 'react';

export function useRoomAbort(): RefObject<AbortController | null> {
  const alive = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    return () => controller.abort();
  }, []);
  return alive;
}
