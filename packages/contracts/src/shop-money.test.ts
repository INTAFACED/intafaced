import { expect, test } from 'vitest';
import { BANK_OPS_SHOP_MONEY } from './bank-ops-procedures.js';

/** One line that the contract refuses takes the whole table away from the operators. Nothing else of ours was ever below zero in rupiah. */
test('what a shop gave for a new guest can go back, and the operators still read their table', () => {
  const back = {
    id: 'returned_guest:0e9d3f0a-5a0e-4c0e-9c55-0d8f6a2f5a11',
    payment: '0e9d3f0a-5a0e-4c0e-9c55-0d8f6a2f5a11',
    what: 'returned_guest',
    at: '2027-01-02T07:39:13.000Z',
    ...{ guest: '0.81', shop: '30000', partner: '0.81', asked: '0.00', ours: '0.00', oursRupiah: '-15000' },
    bookedAt: null,
  };
  expect(BANK_OPS_SHOP_MONEY.output.parse([back])).toEqual([back]);
});
