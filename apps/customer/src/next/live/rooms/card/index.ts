import {
  BANK_CARDS_LIST,
  BANK_CARDS_SET_STATUS,
  BANK_CARDS_PROGRAMME,
  BANK_CARDS_PARTNER_HELD,
} from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_ISSUE } from '@intafaced/contracts/bank-cards-2-procedures';
import { z } from 'zod';
import type { RoomDeps } from '../index.ts';
import type { CardPart } from '../../../plug/rooms/card.ts';

const finish = z.object({
  image: z
    .string()
    .max(1400000)
    .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/)
    .nullable(),
});
export function createCard({ userId, api, again }: RoomDeps): CardPart {
  const signed = () => {
    const id = userId.read();
    if (!id) throw new Error('Sign in to open your cards.');
    return () => {
      if (id !== userId.read()) throw new Error('The account changed. Open Card again.');
    };
  };
  const ready = async () => {
    const check = signed();
    const answer = await api().call(BANK_CARDS_PROGRAMME, undefined);
    check();
    if (!answer.ok || !answer.data.simulated || answer.data.id !== 'card-sim')
      throw new Error('The card service is unavailable. Try again later.');
    return check;
  };
  return {
    owner: userId,
    async list() {
      const check = await ready();
      check();
      const answer = await api().call(BANK_CARDS_LIST, { limit: 200 });
      check();
      if (!answer.ok) throw new Error('Your cards couldn’t be read. Try again.');
      return answer.data.filter((c) => c.simulated && c.issuer === 'card-sim' && c.assetId === 'USDC' && c.cardType === 'virtual');
    },
    async finish(metal) {
      const check = signed();
      const answer = await api().rest('/bank/card-art/' + metal, finish);
      check();
      return answer.ok ? answer.data.image : null;
    },
    async issue(draft) {
      const check = await ready();
      check();
      const answer = await api().call(BANK_CARDS_ISSUE, { ...draft, assetId: 'USDC', cardType: 'virtual' });
      check();
      if (!answer.ok) throw new Error('No answer about this card. Check your cards before trying again.');
      again('card');
      return answer.data.id;
    },
    async change(cardId, status) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_SET_STATUS, { cardId, status });
      check();
      if (!answer.ok) throw new Error('The change isn’t confirmed. Check the card before using it.');
      again('card');
    },
    async notices(cardId) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_PARTNER_HELD, { cardId, limit: 50 });
      check();
      if (!answer.ok) throw new Error('Activity couldn’t be read. Try again.');
      return answer.data.notices ?? [];
    },
  };
}
