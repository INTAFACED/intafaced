import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { Plug } from '../plug';
import { scheduleLists } from './spread-orders.ts';
import { whileSeen } from './use-live.ts';

/** Follow a change to any list, without redrawing Home for a new timestamp alone. */
export function useScheduledOrders(plug: Plug | undefined) {
  // The venue can enable a list after sign-in without replacing the plug.
  const next = plug ? scheduleLists(plug) : [];
  const previous = useRef(next);
  if (next.length !== previous.current.length || next.some((list, i) => list !== previous.current[i])) previous.current = next;
  const lists = previous.current;
  const watch = useCallback(
    (tell: () => void) => {
      const off = lists.map((list) => whileSeen(list.watch)(tell));
      return () => off.forEach((stop) => stop());
    },
    [lists],
  );
  const snapshot = () =>
    JSON.stringify(
      lists.map((list) => {
        const now = list.read();
        return now.is === 'known' ? now.value : now;
      }),
    );
  return useSyncExternalStore(watch, snapshot, snapshot);
}
