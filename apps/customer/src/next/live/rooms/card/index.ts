import { live, LOADING } from '../../store';
import type { RoomDeps } from '../index';
import { tryPhone, tryTaps } from '@intafaced/rail-kit';
import { WALLET_FIRST } from './first.ts';
import { trial, starterId } from './try.ts';
import {
  BANK_CARDS_LIST,
  BANK_CARDS_SET_STATUS,
  BANK_CARDS_PROGRAMME,
  BANK_CARDS_PARTNER_HELD,
} from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_SAMPLE, BANK_CARDS_ISSUE, BANK_CARDS_CHANGE_LIMITS } from '@intafaced/contracts/bank-cards-2-procedures';
import { cardFinish as finish } from '@intafaced/contracts/bank-cards-procedures';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { pressed } from '../../pay/asked.ts';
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
export function createCard(deps: CheckoutDeps & Partial<Pick<RoomDeps, 'read' | 'sign' | 'brought'>>): CardPart {
  const { userId, api, again, moved, read, sign } = deps;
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
  /** The asks that a yes was signed to since this page was opened. */
  const signedAsks = new Set<string>();
  const engine: CardPart = {
    ...trial({ api, userId, moved }),
    ...(sign && {
      walletCard: {
        first: WALLET_FIRST,
        read: async () => (await import('./wallet.ts')).readWalletCard(deps),
        // A late yes still freezes it. One to new limits, after they went back, changes nothing.
        change: async (view, settings) =>
          settings.frozen
            ? (await import('./wallet.ts')).changeWalletCard({ ...deps, sign }, view, settings)
            : pressed({ ...deps, sign }, async (now) => (await import('./wallet.ts')).changeWalletCard(now, view, settings)),
      },
      moreCards: {
        read: async () => (await import('./more.ts')).readCards(deps),
        once: (card) => pressed({ ...deps, sign }, async (now) => (await import('./more.ts')).makeOnce(now, card)),
        end: async (id) => (await import('./more.ts')).endCard({ ...deps, sign }, id),
        endLeave: async () => (await import('./more.ts')).endLeave({ ...deps, sign }),
        find: async (name) => (await import('./more.ts')).findSharer(deps, name),
        share: (card) => pressed({ ...deps, sign }, async (now) => (await import('./more.ts')).shareCard(now, card)),
        answer: (ask, yes) => pressed({ ...deps, sign }, async (now) => (await import('./more.ts')).answerAsk(now, ask, yes, signedAsks)),
        signed: (ask) => signedAsks.has(ask.id),
      },
    }),
    approved: live(
      (get) => get(userId) ?? '',
      (get) => {
        const user = get(userId);
        const unread = { missing: 'unread', why: 'Can’t check card approvals right now.', over: true } as const;
        if (!user || !read) return unread;
        const answer = get(read('card:approved:' + user, (signal) => api().call(BANK_CARDS_LIST, { limit: 200 }, { signal }), 5000));
        if (answer.failure || answer.unsure) return unread;
        if (answer.data === null) return LOADING;
        if (answer.data.length === 200 || answer.data.some((card) => !card.approved)) return unread;
        return { value: answer.data.flatMap((card) => card.approved ?? []), at: answer.at };
      },
    ),
    offline: tryTaps,
    phone: tryPhone,
    async collection(cardId, action, proof) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_SAMPLE, { cardId, action, ...(proof ? { proof } : {}) });
      check();
      if (
        !answer.ok ||
        answer.data.simulated !== true ||
        answer.data.left === undefined ||
        answer.data.state === 'ordered' ||
        answer.data.state === 'activated'
      )
        throw new Error('The card maker hasn’t confirmed. Check the order before trying again.');
      return { state: answer.data.state, left: answer.data.left };
    },
    async sample(cardId, action) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_SAMPLE, { cardId, action });
      check();
      if (
        !answer.ok ||
        answer.data.simulated !== true ||
        answer.data.state === 'making' ||
        answer.data.state === 'active' ||
        answer.data.state === 'locked'
      )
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
        check = signed();
      if (!user) throw new Error('Sign in to create a card.');
      const cards = await engine.list();
      check();
      if (cards.length) {
        const current = cards.find((c) => c.status !== 'closed');
        if (current) return current.id;
        throw new Error('Open the closed card to replace it.');
      }
      return engine.issue({ cardId: starterId(user), designId: 'dragon', purpose: 'Everyday', perAuthorizationLimit: '100' });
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
      if (!result.ok || result.data.id !== card.id) throw new Error('Limits unconfirmed. Refresh the card before saving again.');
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
      if (!answer.ok) throw new Error('New card unconfirmed. Check your cards before trying again.');
      again('card');
      return answer.data.id;
    },
    async change(cardId, status) {
      const check = signed();
      const answer = await api().call(BANK_CARDS_SET_STATUS, { cardId, status });
      check();
      if (!answer.ok || answer.data.id !== cardId || answer.data.status !== status)
        throw new Error('Change unconfirmed. Check the card before using it.');
      again('card');
    },
    async notices(cardId) {
      return (await engine.report(cardId)).notices;
    },
  };
  return engine;
}
