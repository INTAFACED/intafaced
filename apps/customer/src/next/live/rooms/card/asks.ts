import { HELD_CARDS_LIST, heldCardsSchema } from '@intafaced/personal-pay-contract';
import type { Live } from '../../../plug';
import type { CardAsk } from '../../../plug/rooms/card';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';

/** Somebody stands at a till and waits for the answer. */
const EVERY_MS = 10_000;
/** What waits for their yes with a card that they shared. Where that can't be read nothing is claimed: no list here says that nothing waits. */
export function cardAsks({ api, userId, read, running }: Pick<RoomDeps, 'api' | 'userId' | 'read' | 'running'>): Live<readonly CardAsk[]> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<readonly CardAsk[]> => {
      const user = get(userId),
        runs = get(running);
      if (!user || !('value' in runs) || !runs.value.some((one) => one.name === 'people-pay')) return { value: [], at: 0 };
      const now = get(
        read(
          `next-card-asks:${user}`,
          (signal) => api().scopedRest('people-pay', HELD_CARDS_LIST.path, heldCardsSchema, { method: 'GET', signal }),
          EVERY_MS,
        ),
      );
      if (now.data === null) return now.failure ? { value: [], at: now.at } : LOADING;
      return { value: now.data.asks, at: now.at };
    },
  );
}
