import { useEffect, useRef } from 'react';

/** What a live media room (a session's call) must offer to be hung up. */
export type HangUp = { disconnect: (stopTracks?: boolean) => Promise<void> };

/**
 * A live media room a room connects to, kept in step with the room being on screen: `room` holds the connection once
 * made, and `generation` counts the connects begun, so a connect still on its way can tell it was overtaken. When the
 * room leaves the screen the count moves on (a connect that lands later stops) and the call is hung up with its tracks
 * stopped. A room calls this instead of writing its own effect (garden/no-effect-in-product).
 */
export function useMediaRoomConnection<R extends HangUp>() {
  const room = useRef<R | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      const connected = room.current;
      room.current = null;
      void connected?.disconnect(true);
    },
    [],
  );
  return { room, generation };
}
