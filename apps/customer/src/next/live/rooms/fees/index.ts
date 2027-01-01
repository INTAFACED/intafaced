/** What the page about fees has to ask for itself: the part of a group's leader, which belongs to no account. */
import { leadersPartSchema } from '@intafaced/contracts/trade-venue-groups';
import type { FeesPart } from '../../../plug/rooms/fees.ts';
import { groupOf } from '../group/index.ts';
import type { RoomDeps } from '../index.ts';
import { live, LOADING } from '../../store.ts';

const PART_MS = 10 * 60_000,
  AWAY_MS = 60_000;

export function createFees(deps: RoomDeps): FeesPart {
  const part = deps.read(
    'next-leaders-part',
    (signal) => deps.api().rest('/groups/leaders-part', leadersPartSchema, { signal }),
    PART_MS,
    undefined,
    AWAY_MS,
  );
  return {
    leadersPart: live(
      () => '',
      (get) => {
        const { data, failure, at } = get(part);
        if (data) return { value: data.usual, at, ...(failure ? { late: true as const } : {}) };
        return failure ? { missing: 'unread', why: 'A leader’s part can’t be read right now.' } : LOADING;
      },
    ),
    mine: groupOf(deps).mine,
  };
}
