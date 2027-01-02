import { BACKS_WAITING, PAID_INTO_READ } from '@intafaced/get-paid-contract';
import type { Live } from '../../../plug';
import type { BackWaiting, IntoWaiting } from '../../../plug/rooms/get-paid';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';

/** It leaves within minutes, and then nobody should still read that it waits. */
const EVERY_MS = 15_000;
/** Most people have given nothing back, and then this is asked as good as never. Whoever does it here asks right away (`look` in `index.ts`). */
const SELDOM_MS = 10 * 60_000;
/** The refunds that they signed and that haven't left. Where that can’t be read nothing is claimed: no list here says that nothing waits. */
export function backsWait({
  api,
  userId,
  address,
  quiet,
  read,
  running,
}: Pick<RoomDeps, 'api' | 'userId' | 'address' | 'quiet' | 'read' | 'running'>): Live<readonly BackWaiting[]> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<readonly BackWaiting[]> => {
      const user = get(userId),
        runs = get(running);
      if (!user || !('value' in runs) || !runs.value.some((one) => one.name === 'get-paid')) return { value: [], at: 0 };
      const ask = (name: string, every: number) =>
          get(
            read(
              `next-get-paid:${user}:${name}`,
              (signal) => api().scopedRest('get-paid', BACKS_WAITING.path, BACKS_WAITING.output, { method: 'GET', signal }),
              every,
            ),
          ),
        first = ask('waits', SELDOM_MS);
      if (first.data === null) return first.failure ? { value: [], at: first.at } : LOADING;
      if (first.data.waiting.length === 0) return { value: [], at: first.at };
      const often = ask('waits-now', EVERY_MS),
        now = often.data ? often : first,
        wallet = get(address);
      return {
        value: (now.data ?? first.data).waiting.map((one) => ({
          ...one,
          byItself: wallet !== null && one.from.toLowerCase() === wallet && quiet?.(wallet) === true,
        })),
        at: now.at,
      };
    },
  );
}

/** It can be stopped for a day, and whoever didn't ask for it should read of it soon. */
const INTO_MS = 60_000;
/** The other wallet that waits to be paid what they sell. Where that can’t be read nothing is claimed here either: the notice of it still stands in their list. */
export function intoWaits({
  api,
  userId,
  read,
  running,
}: Pick<RoomDeps, 'api' | 'userId' | 'read' | 'running'>): Live<readonly IntoWaiting[]> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<readonly IntoWaiting[]> => {
      const user = get(userId),
        runs = get(running);
      if (!user || !('value' in runs) || !runs.value.some((one) => one.name === 'get-paid')) return { value: [], at: 0 };
      const { data, failure, at } = get(
        read(
          `next-get-paid:${user}:into`,
          (signal) => api().scopedRest('get-paid', PAID_INTO_READ.path, PAID_INTO_READ.output, { method: 'GET', signal }),
          INTO_MS,
        ),
      );
      if (data === null) return failure ? { value: [], at } : LOADING;
      return { value: data.next ? [data.next] : [], at };
    },
  );
}
