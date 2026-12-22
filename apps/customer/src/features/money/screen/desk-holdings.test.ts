import { expect, it } from 'vitest';
import { deskHoldings } from './desk-holdings';
import { standing, type PartInput } from './standing';

const AS_OF = '2026-12-22T00:00:00.000Z';
const PRICES = {
  published: true as const,
  test: true,
  source: 'TEST price list',
  asOf: AS_OF,
  prices: [
    { asset: 'USDC', usd: '1' },
    { asset: 'ETH', usd: '2000' },
  ],
};
const wallet = (rows: { asset: string; amount: string }[], missing?: string[]): PartInput => ({
  id: 'wallet',
  label: 'TEST wallet',
  read: { state: 'read', asOf: AS_OF, rows, ...(missing ? { missing } : {}) },
});
const ready = (part: PartInput) => deskHoldings(standing([part], PRICES, 'USD'), null, null).withdrawableUsd.wallet;

// Catches: "Ready to move now: Nothing" for a wallet whose token couldn't be read, or the part that was read shown as the whole.
it('gives no amount ready to move while one token of the wallet is unread', () => {
  expect(ready(wallet([], ['USDC']))).toBeUndefined();
  expect(ready(wallet([{ asset: 'ETH', amount: '1' }], ['USDC']))).toBeUndefined();
  expect(ready(wallet([]))).toBe('0');
  expect(ready(wallet([{ asset: 'ETH', amount: '1' }]))).toBe('2000');
});
