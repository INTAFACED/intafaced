import type { Plug } from '../plug';
import { ownSchedules, spreadsIn, TWAP_ORDERS, twapsIn } from './spread.ts';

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

export const scheduleLists = (plug: Plug) => sources(plug).map(({ live }) => live);

// An unknown list has its own warning in Upcoming.
export const waitingSchedules = (plug: Plug) => scheduleLists(plug).filter((list) => list.read().is !== 'unknown');
