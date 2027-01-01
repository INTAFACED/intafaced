import { payAndFollow } from '../follow-bill.ts';
import { keccak256Text } from '../../../../features/protocol/wallet/address';
import { BANK_CARDS_BILL, BANK_CARDS_OPEN_BILL, BANK_CARDS_TILL_READY } from '@intafaced/contracts/bank-cards-2-procedures';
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
const bookPrice = () => '1265';
export function bookBill(user: string) {
  return { id: reference(['station-books', user]), shop: 'Station Books', category: '5942', minor: bookPrice() };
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
    passPrice: bookPrice,
    async shopPass(cardId: string, action: 'open' | 'pay' | 'back' | 'read') {
      const user = userId.read();
      const failed = () => new Error('The merchant hasn’t confirmed. Check this receipt again.');
      if (!user || !(await tillReady()) || userId.read() !== user) throw failed();
      const terms = bookBill(user);
      const result =
        action === 'open' ? await api().call(BANK_CARDS_OPEN_BILL, terms) : await api().call(BANK_CARDS_BILL, { id: terms.id });
      if (userId.read() !== user || !result.ok) throw failed();
      const bill = result.data;
      if (
        !bill.seller ||
        bill.id !== terms.id ||
        bill.shop !== terms.shop ||
        bill.category !== terms.category ||
        bill.minor !== terms.minor
      )
        throw failed();
      if (action === 'pay' && (bill.state === 'open' || bill.state === 'declined'))
        return payAndFollow({ api, userId, moved }, terms, cardId, 'pass');
      if (action === 'back' && bill.state === 'paid' && bill.mine && bill.cardId)
        return payAndFollow({ api, userId, moved }, terms, bill.cardId, 'passReturn');
      return bill;
    },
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
