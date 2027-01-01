import type { Spend } from '@intafaced/personal-pay-contract';
import { expect, it } from 'vitest';
import { shopsIn } from './abroad.ts';

// Catches: a rupiah shop paid from the wallet missing from the list, so that whoever closed its receipt can't find it and pays again.
it('lists shops in Indonesia and abroad and what was paid with a pass, and nothing that never left or went to somebody else', () => {
  const one = (id: string, way: Spend['way'], state: Spend['state']): Spend =>
    ({ id, way, state, agreed: '{}', payee: id, title: 'Rp 45,000', createdAt: '2027-01-01T14:19:00Z' }) as Spend;
  const spends = [
    one('rupiah', 'shop', 'paid'),
    one('bath', 'shop-th', 'returned'),
    one('unsigned', 'shop', 'to_sign'),
    one('never', 'shop', 'missed'),
    one('card', 'card', 'paid'),
    one('pass', 'pass', 'paid'),
  ];
  expect(shopsIn(spends).map(({ id }) => id)).toEqual(['rupiah', 'bath', 'pass']);
});
