import { it, expect } from 'vitest';
import { parseAmount as amount, ZERO } from '@intafaced/ledger-client/money';
import { bookedNet } from './profit-lock-net.js';
const start = new Date(1000),
  end = new Date(2000);
const quote = new Map([['BTC', 'USDC']]);
const open = {
  fillId: 'a',
  symbol: 'BTC',
  filledAt: start,
  realisedPnl: null,
  feeAsset: 'USDC',
  venueFee: amount('0.01'),
  builderFee: amount('0.03'),
};
const close = { ...open, fillId: 'b', realisedPnl: amount('12'), settledPnl: amount('11.5'), settlementAdjustment: amount('-0.1') };
const funding = { paymentId: 'one', periodAt: start, asset: 'USDC', amount: amount('-1.01') };
it('includes both fees, booked settlement and signed funding exactly once', () => {
  expect(bookedNet([open, close], [funding], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toBe(amount('10.31'));
  expect(
    bookedNet([{ ...close, filledAt: end }], [{ ...funding, periodAt: end }], { quoteOf: quote, asset: 'USDC', from: start, until: end }),
  ).toBe(ZERO);
});
it('refuses to reward duplicate history or unknown costs', () => {
  expect(() => bookedNet([open, open], [], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toThrow();
  expect(() => bookedNet([], [funding, funding], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toThrow();
  expect(() => bookedNet([{ ...open, feeAsset: 'BTC' }], [], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toThrow();
});
