import { BANK_PAY_TILL_SALES } from '@intafaced/contracts/bank-pay-procedures';
import type { Live } from '../../../plug';
import type { Held } from '../../../plug/more';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';

const EVERY_MS = 300_000,
  NONE: readonly Held[] = [];
const IN = {
  usd: { id: 'own-till', title: 'Your shop’s till', called: ['my till'], tells: 'Take a payment at your shop.', part: 'till' },
  idr: { id: 'own-shop', title: 'Your rupiah till', called: ['my rupiah till'], tells: 'Take a payment at your shop.', part: 'shop' },
} as const satisfies Record<string, Held>;
/** The till of a shop that this person opened, in dollars or in rupiah. None while nobody can say: then nothing claims that they have one. */
export function ownTill({ api, userId, read }: Pick<RoomDeps, 'api' | 'userId' | 'read'>, till?: 'usd'): Live<readonly Held[]> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<readonly Held[]> => {
      const user = get(userId);
      if (!user) return { value: NONE, at: 0 };
      const now = get(
        read(
          `next-own-till:${till ?? 'idr'}:${user}`,
          (signal) => api().call(BANK_PAY_TILL_SALES, till ? { till } : undefined, { signal }),
          EVERY_MS,
        ),
      );
      if (now.data === null) return now.failure ? { value: NONE, at: now.at } : LOADING;
      return { value: now.data.shop ? [IN[till ?? 'idr']] : NONE, at: now.at };
    },
  );
}
