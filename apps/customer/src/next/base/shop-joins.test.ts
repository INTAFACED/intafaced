import { expect, it } from 'vitest';
import { shopJoins, shopJoinsLink } from './shop-joins';

const AT = 'https://x.example';
const said = (amount: string | null) => shopJoins(shopJoinsLink(amount, AT).slice(`${AT}/my/till/`.length));

// Catches: a price that reaches the shop ten times too large or a cent off, because the address holds cents.
it('brings the price to the shop to the cent', () => {
  for (const [typed, reads] of [
    ['24.50', '24.50'],
    ['24.5', '24.50'],
    ['24', '24.00'],
    ['0.05', '0.05'],
    ['1410.5', '1410.50'],
    ['9999999.99', '9999999.99'],
  ] as const)
    expect(said(typed)).toEqual({ amount: reads });
  // What is no price at a counter is left for the shop to type, and never cut into another one.
  for (const typed of [null, '0', '0.001', '24.555', '10000000']) expect(said(typed)).toEqual({ amount: null });
});

// Catches: another page of the till, or a made-up address, drawn as a waiting customer.
it('reads nothing into other pages of the till', () => {
  for (const at of ['', 'sale/abcdefghijkl', 'guests', 'guest/', 'guest/012', 'guest/-5', 'guest/1e9', 'guest/12/3', 'guest/1234567890'])
    expect(shopJoins(at)).toBeNull();
});
