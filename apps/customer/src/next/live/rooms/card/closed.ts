import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_TILL_READY } from '@intafaced/contracts/bank-cards-2-procedures';
import type { Live } from '../../../plug';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';
import { WALLET_FIRST } from './first.ts';

const EVERY_MS = 60_000;
/**
 * Nobody can get a card now, and this person has none: then the room has nothing for them. Somebody with a card, a closed one too, keeps the way to it.
 * Without an answer it isn't closed: the room itself says what can't be read.
 */
export function cardsClosed({
  api,
  userId,
  read,
  sign,
  address,
}: Pick<RoomDeps, 'api' | 'userId' | 'read'> & Partial<Pick<RoomDeps, 'sign' | 'address'>>): Live<boolean> {
  return live(
    (get) => get(userId) ?? '',
    (get): Answer<boolean> => {
      const user = get(userId);
      // Wallet cards can be made even while the Spending card programme is closed.
      if (!user || (WALLET_FIRST && sign && address && get(address))) return { value: false, at: 0 };
      const makes = get(read(`card:makes:${user}`, (signal) => api().call(BANK_CARDS_TILL_READY, undefined, { signal }), EVERY_MS));
      if (makes.data === null) return makes.failure ? { value: false, at: makes.at } : LOADING;
      if (makes.data.ready) return { value: false, at: makes.at };
      const has = get(read(`card:any:${user}`, (signal) => api().call(BANK_CARDS_LIST, { limit: 1 }, { signal }), EVERY_MS));
      if (has.data === null) return has.failure ? { value: false, at: has.at } : LOADING;
      return { value: has.data.length === 0, at: has.at };
    },
  );
}
