import { payAndFollow } from '../follow-bill.ts';
import { keccak256Text } from '../../../../features/protocol/wallet/address';
import { BANK_CARDS_OPEN_BILL, BANK_CARDS_TILL_READY } from '@intafaced/contracts/bank-cards-2-procedures';
import type { CheckoutDeps } from '../checkout-deps.ts';

function reference(fields: string[]) {
  const hex = keccak256Text(JSON.stringify(fields)).replace(/^0x/, '');
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}
export function starterId(user: string) {
  return reference(['first-card', user]);
}

// Previewing the purchase must never create a bill or reserve Spending.
function cafeOffer() {
  return { shop: 'Corner Cafe', minor: '450' };
}

/** A single cafe receipt follows the account across cards and devices. */
export function cafeBill(user: string, attempt = 'first') {
  return {
    id: reference(['test-cafe', user, attempt]),
    ...cafeOffer(),
    category: '5812',
  };
}
export function trial({ api, userId, moved }: Pick<CheckoutDeps, 'api' | 'userId' | 'moved'>) {
  async function tillReady() {
    const user = userId.read();
    if (!user) return false;
    try {
      const result = await api().call(BANK_CARDS_TILL_READY, undefined);
      return userId.read() === user && result.ok && result.data.ready;
    } catch {
      return false;
    }
  }
  return {
    tillReady,
    trial: cafeOffer,
    async tryOut(cardId: string, medium?: 'metal') {
      const user = userId.read();
      if (!user || !(await tillReady()) || user !== userId.read()) throw new Error('The test till isn’t available.');
      const terms = medium ? cafeBill(user, 'metal/' + cardId) : cafeBill(user);
      const opened = await api().call(BANK_CARDS_OPEN_BILL, terms);
      if (
        userId.read() !== user ||
        !opened.ok ||
        !opened.data.seller ||
        opened.data.id !== terms.id ||
        opened.data.shop !== terms.shop ||
        opened.data.minor !== terms.minor ||
        opened.data.category !== terms.category
      )
        throw new Error('Couldn’t confirm the test bill.');
      if (opened.data.state === 'expired') throw new Error('This test bill expired. Check your card activity before trying again.');
      if (['paid', 'refunded', 'partially_refunded'].includes(opened.data.state)) {
        moved();
        return;
      }
      const receipt = await payAndFollow({ api, userId, moved }, terms, cardId, medium);
      if (receipt.state === 'declined') throw new Error('The test purchase was declined. Check your card activity before trying again.');
      if (receipt.state !== 'paid') throw new Error('The till is still checking. See your card activity before trying again.');
    },
  };
}
