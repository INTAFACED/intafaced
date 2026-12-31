import { tryPhone, tryTaps } from '@intafaced/rail-kit';
import { trial } from './try.ts';
import {
  BANK_CARDS_LIST,
  BANK_CARDS_SET_STATUS,
  BANK_CARDS_PROGRAMME,
  BANK_CARDS_PARTNER_HELD,
} from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_SAMPLE, BANK_CARDS_ISSUE, BANK_CARDS_CHANGE_LIMITS } from '@intafaced/contracts/bank-cards-2-procedures';
import { cardFinish as finish } from '@intafaced/contracts/bank-cards-procedures';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { explainNotices, why } from './notices.ts';
import type { CardPart, PocketCard, CardSettings } from '../../../plug/rooms/card.ts';

function controls(c: PocketCard | CardSettings) {
  return {
    perAuthorizationLimit: c.perAuthorizationLimit,
    ...(c.purpose ? { purpose: c.purpose } : {}),
    ...(c.onlyMerchant ? { onlyMerchant: c.onlyMerchant } : {}),
    ...(c.onlyCategory ? { onlyCategory: c.onlyCategory } : {}),
  };
}
export function createCard({ userId, api, again, alone, address, moved }: CheckoutDeps): CardPart {
  let pending: { user: string; id: string } | undefined;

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
  const engine: CardPart = {
    ...trial({ api, userId, moved }),
    offline: tryTaps,
    phone: tryPhone,
    async sample(cardId, action) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_SAMPLE, { cardId, action });
      check();
      if (!answer.ok || answer.data.simulated !== true)
        throw new Error('Couldn’t confirm your test sample. Check its status before trying again.');
      return answer.data.state;
    },
    categories: [
      { code: '5411', name: 'Groceries' },
      { code: '5812', name: 'Restaurants' },
      { code: '5814', name: 'Fast food' },
      { code: '4511', name: 'Airlines' },
      { code: '7011', name: 'Hotels' },
      { code: '5541', name: 'Fuel' },
      { code: '5912', name: 'Pharmacies' },
      { code: '4121', name: 'Taxis' },
      { code: '5942', name: 'Bookshops' },
    ],
    async first() {
      const user = userId.read(),
        wallet = address.read(),
        check = signed();
      if (!user || !wallet) throw new Error('Sign in to create a card.');
      const result = await alone(wallet, async () => {
        check();
        const cards = await engine.list();
        check();
        if (cards.length) {
          const current = cards.find((c) => c.status !== 'closed');
          if (current) return current.id;
          throw new Error('Open your closed card to replace it.');
        }
        if (!pending || pending.user !== user) pending = { user, id: crypto.randomUUID() };
        const id = await engine.issue({ cardId: pending.id, designId: 'dragon', purpose: 'Everyday', perAuthorizationLimit: '100' });
        check();
        pending = undefined;
        return id;
      });
      check();
      if (!result) throw new Error('Another change is in progress. Check your cards in a moment.');
      return result.done;
    },
    async settings(card, next) {
      const check = await ready();
      check();
      const result = await api().call(BANK_CARDS_CHANGE_LIMITS, {
        ...controls(next),
        purpose: next.purpose,
        cardId: card.id,
        previous: controls(card),
      });
      check();
      if (!result.ok || result.data.id !== card.id) throw new Error('Limits weren’t confirmed. Refresh your card before saving again.');
      again('card');
    },
    async report(cardId) {
      const check = signed();
      const [answer, all] = await Promise.all([api().call(BANK_CARDS_PARTNER_HELD, { cardId, limit: 50 }), engine.list()]);
      check();
      const card = all.find((c) => c.id === cardId);
      if (!answer.ok || !card) throw new Error('Couldn’t read this card. Try again.');
      const c = answer.data.capacity;
      return {
        available: c?.available ?? null,
        held: c?.held ?? null,
        spending: c?.spending ?? null,
        limit: c?.limit ?? card.perAuthorizationLimit,
        why: why(c?.reason, c?.waiting),
        notices: explainNotices(answer.data.notices ?? [], card.status === 'frozen'),
      };
    },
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
      if (!answer.ok || answer.data.id !== cardId || answer.data.status !== status)
        throw new Error('The change isn’t confirmed. Check the card before using it.');
      again('card');
    },
    async notices(cardId) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_PARTNER_HELD, { cardId, limit: 50 });
      check();
      if (!answer.ok) throw new Error('Activity couldn’t be read. Try again.');
      return explainNotices(answer.data.notices ?? [], false);
    },
  };
  return engine;
}
