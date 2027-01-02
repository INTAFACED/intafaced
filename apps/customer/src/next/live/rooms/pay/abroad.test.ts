import type { Spend } from '@intafaced/personal-pay-contract';
import { expect, it } from 'vitest';
import type { MovedFor } from '@intafaced/get-paid-contract';
import { abroadPay, shopsIn, soldTo, underWayIn, withBacks } from './abroad.ts';

// Catches: a shop paid from the wallet or with a card missing from the list, so that whoever closed its receipt can't find it and pays again.
it('lists shops in Indonesia and abroad, and what was paid with a card or a pass, and nothing that never left', () => {
  const one = (id: string, way: Spend['way'], state: Spend['state']): Spend =>
    ({ id, way, state, agreed: '{}', payee: id, title: 'Rp 45,000', createdAt: '2027-01-01T14:19:00Z' }) as Spend;
  const spends = [
    one('rupiah', 'shop', 'paid'),
    one('bath', 'shop-th', 'returned'),
    one('unsigned', 'shop', 'to_sign'),
    one('never', 'shop', 'missed'),
    { ...one('card', 'card', 'paid'), sharedBy: 'ada' },
    one('asked', 'card', 'to_sign'),
    one('pass', 'pass', 'paid'),
  ];
  const list = shopsIn(spends);
  expect(list.map(({ id }) => id)).toEqual(['rupiah', 'bath', 'card', 'pass']);
  expect(list.map(({ sharedBy }) => sharedBy)).toEqual([undefined, undefined, 'ada', undefined]);
});

// Catches: a purchase that says all of it left the wallet after the shop gave some back, and a holder of somebody's card who hears of that one's refund.
it('puts to a sale at our own till what Activity says came back of it, and to no other payment', () => {
  const [own, lent, abroad] = shopsIn([
    { id: 'own', way: 'card', state: 'paid', agreed: '{}', amount: '9', refunded: '0' } as Spend,
    { id: 'lent', way: 'card', state: 'paid', agreed: '{}', amount: '9', refunded: '0', sharedBy: 'ada' } as Spend,
    { id: 'abroad', way: 'shop-th', state: 'paid', agreed: '{}', amount: '9', refunded: '0' } as Spend,
  ]);
  const got = (of: string, amount: string, at: string): MovedFor => ({
    ...{ hash: at, did: 'got_back', who: '@shop', for: 'Coffee' },
    back: { of, amount, at },
  });
  const moved = [
    got('own', '1.5', '2027-01-03T10:00:00Z'),
    got('other', '4', '2027-01-02T12:00:00Z'),
    got('own', '3.33', '2027-01-02T10:00:00Z'),
    got('lent', '9', '2027-01-02T09:00:00Z'),
  ];
  expect(withBacks(own!, 'own', moved).backs).toEqual([
    { amount: '3.33', at: Date.parse('2027-01-02T10:00:00Z') },
    { amount: '1.5', at: Date.parse('2027-01-03T10:00:00Z') },
  ]);
  expect(withBacks(own!, 'own', []).backs).toEqual([]);
  // Nobody can say: that isn't "nothing came back".
  expect(withBacks(own!, 'own', null).backs).toBeNull();
  for (const one of [lent!, abroad!]) expect(withBacks(one, one.id, moved).backs).toBeUndefined();
});

const UNWIRED = 'edge.upstream_unwired';
/** The two services behind it: who keeps the cards, and who keeps the till. */
const lists = (moved: readonly MovedFor[] | string): Parameters<typeof abroadPay>[0] => {
  const no = (code: string) => ({ ok: false, reason: 'error', message: '', code });
  const api = {
    scopedRest: async (service: string, path: string) =>
      service === 'get-paid'
        ? typeof moved === 'string'
          ? no(moved)
          : { ok: true, data: { moved } }
        : path.endsWith('/spends')
          ? { ok: true, data: { spends: [] } }
          : no('personal_pay.not_found'),
  };
  return { api: () => api } as never;
};
// Catches: a shop paid straight from the wallet that is missing on Pay, one that reads "nothing was paid" while the till is silent, and its lost refund.
it('has what was bought at our own till straight from the wallet, and says when nobody can tell', async () => {
  const at = '2027-01-02T10:00:00Z',
    moved: MovedFor[] = [
      { hash: '2', did: 'got_back', who: '@shop', for: 'Bread', back: { of: 'b', amount: '1.25', at } },
      { hash: '1', did: 'bought', who: '@shop', for: 'Bread', paid: { id: 'b', amount: '4', at, final: true } },
      { hash: '0', did: 'bought', who: '@shop', for: 'With a card' },
    ],
    bread = {
      id: 'b',
      way: 'till',
      state: 'paid',
      shop: '@shop',
      total: 'Bread',
      amount: '4',
      backs: [{ amount: '1.25', at: Date.parse(at) }],
    };
  expect(soldTo(moved)).toMatchObject([bread]);
  const open = abroadPay(lists(moved));
  expect(await open.lately()).toMatchObject({ paid: [bread], lost: false });
  expect(await open.look('b')).toMatchObject(bread);
  expect(await open.look('another')).toBeNull();
  const silent = abroadPay(lists('edge.upstream_unavailable'));
  expect(await silent.lately()).toEqual({ paid: [], lost: true });
  await expect(silent.look('b')).rejects.toThrow('No answer');
  // No till here at all is an answer.
  expect(await abroadPay(lists(UNWIRED)).lately()).toEqual({ paid: [], lost: false });
  expect(await abroadPay(lists(UNWIRED)).look('b')).toBeNull();
});

// Catches: a payment that can still leave missing from what a freeze leaves, because it went to a card or a bill and not to a shop.
it('says of every way what is still under way, and nothing that is over or was never signed', () => {
  const one = (state: Spend['state'], way: Spend['way'] = 'shop', until: string | null = null): Spend =>
    ({ id: `${way} ${state}`, way, state, payee: 'Kopi', amount: '2.47', until }) as Spend;
  const spends = [
    ...(['to_sign', 'paid', 'returned', 'missed', 'unclear'] as const).map((state) => one(state)),
    one('sending', 'card'),
    one('held', 'shop-th', '2027-01-01T14:19:00Z'),
  ];
  expect(underWayIn(spends)).toEqual([
    { id: 'shop unclear', state: 'unclear', payee: 'Kopi', amount: '2.47', until: null },
    { id: 'card sending', state: 'sending', payee: 'Kopi', amount: '2.47', until: null },
    { id: 'shop-th held', state: 'held', payee: 'Kopi', amount: '2.47', until: Date.parse('2027-01-01T14:19:00Z') },
  ]);
});
