import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { Plug } from '../plug';
import { ownSchedules, spreadsIn, TWAP_ORDERS, twapsIn } from './spread';
import { whileSeen } from './use-live';

/** The same account-scoped lists drive the first answer, its updates and the empty state. */
function sources(plug: Plug) {
  if (!ownSchedules(plug)) return [];
  const timed = plug.overTime;
  const local = plug.spreads?.orders;
  return [
    ...(timed ? [{ live: timed, label: TWAP_ORDERS, read: () => twapsIn(timed.read()) }] : []),
    ...(local ? [{ live: local, label: 'spread orders', read: () => spreadsIn(local.read()) }] : []),
  ];
}

export function scheduledOrders(plug: Plug) {
  const groups = sources(plug).map(({ label, read }) => ({ label, ...read() }));
  const sizes = groups.map((group) => group.current.length);
  return {
    groups,
    sizes,
    count: sizes.reduce((n, size) => n + size, 0),
    doubts: groups.map((group) => group.doubt).filter(Boolean),
    unread: groups
      .map((group) => group.unread)
      .filter(Boolean)
      .join(' · '),
  };
}

// An unknown list has its own warning in Upcoming.
export const waitingSchedules = (plug: Plug) =>
  sources(plug)
    .map(({ live }) => live)
    .filter((list) => list.read().is !== 'unknown');

/** Follow a change to any list, without redrawing Home for a new timestamp alone. */
export function useScheduledOrders(plug: Plug | undefined) {
  // The venue can enable a list after sign-in without replacing the plug.
  const next = plug ? sources(plug).map(({ live }) => live) : [];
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
