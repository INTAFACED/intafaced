import { useEffect, useRef } from 'react';

export type HangUp = { disconnect: (stopTracks?: boolean) => Promise<void> };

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
