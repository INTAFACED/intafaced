import { it, expect } from 'vitest';
import { compareWays, type Quote } from './quote.js';
const bill = { merchant: 'bakery', currency: 'GBP', minor: 402n, debitCurrency: 'USDC' };
const qr: Quote = { ...bill, way: 'qr', principal: 5020000n, fee: 30000n, remainder: 0n, accepted: true, until: 123 };
it('compares only current quotes for exactly this shop and amount, including unused pass value', () => {
  const ways = compareWays(
    bill,
    [qr, { ...qr, way: 'pass', principal: 4000000n, remainder: 1100000n }, { ...qr, way: 'card', fee: 29999n }],
    { now: 122, waiting: false },
  );
  expect(ways.map((x) => [x.way, x.total])).toEqual([
    ['card', 5049999n],
    ['qr', 5050000n],
    ['pass', 5130000n],
  ]);
});
it('unknowns and a lost reply never turn into a cheaper second payment', () => {
  for (const delta of [
    { merchant: 'chemist' },
    { minor: 401n },
    { currency: 'EUR' },
    { accepted: null },
    { accepted: false },
    { fee: null },
    { fee: -1n },
    { until: 122 },
    { debitCurrency: 'USDT' },
  ]) {
    expect(compareWays(bill, [{ ...qr, ...delta }], { now: 122, waiting: false }).at(0)?.total).toBeNull();
  }
  expect(compareWays(bill, [qr], { now: 122, waiting: true }).at(0)?.total).toBeNull();
});
