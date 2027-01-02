import { BANK_PAY_TILL_ASKS } from '@intafaced/contracts/bank-pay-procedures';
import type { Live } from '../../../plug';
import type { RefundAsked } from '../../../plug/rooms/shop';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';

/** A guest waits at the till for the answer. */
const EVERY_MS = 10_000;
/** Most people have no shop with cashiers, and then this is asked as good as never. */
const SELDOM_MS = 10 * 60_000;
/** What cashiers ask this person to give back. Where that can’t be read nothing is claimed: no list here says that nothing waits. */
export function shopAsks({ api, userId, read }: Pick<RoomDeps, 'api' | 'userId' | 'read'>): Live<readonly RefundAsked[]> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<readonly RefundAsked[]> => {
      const user = get(userId);
      if (!user) return { value: [], at: 0 };
      const ask = (name: string, every: number) =>
          get(read(`next-shop-${name}:${user}`, (signal) => api().call(BANK_PAY_TILL_ASKS, undefined, { signal }), every)),
        first = ask('sells', SELDOM_MS);
      if (first.data && !first.data.sells) return { value: [], at: first.at };
      if (first.data === null) return first.failure ? { value: [], at: first.at } : LOADING;
      const now = ask('asks', EVERY_MS);
      if (now.data === null) return now.failure ? { value: [], at: now.at } : { value: first.data.asks, at: first.at };
      return { value: now.data.asks, at: now.at };
    },
  );
}
