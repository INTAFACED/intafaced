import { useMemo, useSyncExternalStore } from 'react';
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
  const { watch, snapshot } = useMemo(() => {
    const lists = plug ? sources(plug) : [];
    const watch = (tell: () => void) => {
      const off = lists.map(({ live }) => whileSeen(live.watch)(tell));
      return () => off.forEach((stop) => stop());
    };
    const snapshot = () =>
      JSON.stringify(
        lists.map(({ live }) => {
          const now = live.read();
          return now.is === 'known' ? now.value : now;
        }),
      );
    return { watch, snapshot };
  }, [plug]);
  return useSyncExternalStore(watch, snapshot, snapshot);
}
