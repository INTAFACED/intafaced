import {
  BANK_CARDS_OPEN_BILL,
  BANK_CARDS_BILL,
  BANK_CARDS_PAY_BILL,
  BANK_CARDS_TILL_READY,
} from '@intafaced/contracts/bank-cards-2-procedures';
import { identify } from './identify.ts';
import { readShop } from '@intafaced/rail-kit';
import type { RoomDeps } from '../index.ts';
import type { PayPart, TillBill } from '../../../plug/rooms/pay.ts';
import { createCard } from '../card/index.ts';
export function createPay(deps: RoomDeps): PayPart {
  const { api, userId } = deps;
  async function ask(run: () => Promise<{ ok: false } | { ok: true; data: TillBill }>) {
    const user = userId.read();
    if (!user) throw new Error('Sign in first.');
    const answer = await run();
    if (!answer.ok || userId.read() !== user) throw new Error('No answer from the till.');
    return answer.data;
  }
  return {
    card: createCard(deps),
    identify: (text) => identify(text, location.origin),
    async tillReady() {
      const user = userId.read();
      if (!user) return false;
      try {
        const answer = await api().call(BANK_CARDS_TILL_READY, undefined);
        return userId.read() === user && answer.ok && answer.data.ready;
      } catch {
        return false;
      }
    },
    scan: readShop,
    open: (terms) => ask(() => api().call(BANK_CARDS_OPEN_BILL, terms)),
    look: (id) => ask(() => api().call(BANK_CARDS_BILL, { id })),
    async confirm({ id, shop, category, minor }, cardId) {
      const answer = await ask(() => api().call(BANK_CARDS_PAY_BILL, { id, shop, category, minor, cardId }));
      if (answer.state === 'paid') deps.moved();
      return answer;
    },
  };
}
