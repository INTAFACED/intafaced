import { PASS_SHOPS } from '@intafaced/personal-pay-contract';
import type { Live } from '../../../plug';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';

const EVERY_MS = 300_000;
/** Nobody supplies passes here, or an older service doesn't know them: then no list offers the room. Without an answer it isn't offered either. */
export function passesClosed({ api, userId, read }: Pick<RoomDeps, 'api' | 'userId' | 'read'>): Live<boolean> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<boolean> => {
      const user = get(userId);
      if (!user) return { value: true, at: 0 };
      const { path, output, method } = PASS_SHOPS,
        now = get(read(`next-pass-shops:${user}`, (signal) => api().scopedRest('people-pay', path, output, { method, signal }), EVERY_MS));
      if (now.data === null) return now.failure ? { value: true, at: now.at } : LOADING;
      return { value: now.data.shops.length === 0, at: now.at };
    },
  );
}
