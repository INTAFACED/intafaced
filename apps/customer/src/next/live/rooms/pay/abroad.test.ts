import type { Spend } from '@intafaced/personal-pay-contract';
import { expect, it } from 'vitest';
import { shopsIn, underWayIn } from './abroad.ts';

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
