/**
 * A room's watch on the tab's live market (svc-ws's multiplexed stream), kept in step with the room: `start` opens the
 * watch and returns its stop; it runs again only when `key` changes, and stops when the room goes. Each call reads the
 * latest `start`, so a room passes a fresh closure every render and nothing is watched again for it
 * (garden/no-effect-in-product: the room calls this instead of writing its own effect).
 */
import { useEffect, useRef } from 'react';

export function useLiveMarketWatch(start: () => () => void, key: string): void {
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => latest.current(), [key]);
}
