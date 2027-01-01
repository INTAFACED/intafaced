// @vitest-environment happy-dom
/** What trading costs, as Money lists it for each kind of market. */
import { expect, it } from 'vitest';
import { ratesOf } from './rooms';

type Market = Parameters<typeof ratesOf>[0][number];
const known = (value: string) => ({ known: true as const, value });
const UNKNOWN = { known: false as const };
const future = (symbol: string): Market => ({ symbol, kind: 'perpetual', takerFeeBps: known('4.5'), makerFeeBps: known('1.5') }) as Market;
const coin = (symbol: string, more: Partial<Market> = {}): Market =>
  ({ symbol, kind: 'spot', takerFeeBps: UNKNOWN, makerFeeBps: UNKNOWN, ...more }) as Market;
const OWN = { takerFeeBps: known('7'), makerFeeBps: known('4') };

// Catches: a table with one rate for futures while a coin bought here was charged 0.07% and one sold 0.075% (#18753).
it('names what buying and selling a coin costs, each at what is really charged', () => {
  expect(
    ratesOf(
      [future('BTC-PERP'), future('ETH-PERP'), future('SOL-PERP'), coin('HYPE-USDC'), coin('SOL-USDC')],
      { trade: '0.00005', sale: '0.001' },
      OWN,
    ),
  ).toEqual([
    {
      name: 'Futures',
      markets: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'],
      now: { exchange: '0.00045', ours: '0.00005' },
      waits: { exchange: '0.00015', ours: '0.00005' },
    },
    {
      name: 'Buying a coin',
      markets: ['HYPE-USDC', 'SOL-USDC'],
      now: { exchange: '0.0007', ours: '0' },
      waits: { exchange: '0.0004', ours: '0' },
    },
    {
      name: 'Selling a coin',
      markets: ['HYPE-USDC', 'SOL-USDC'],
      now: { exchange: '0.0007', ours: '0.001' },
      waits: { exchange: '0.0004', ours: '0.001' },
    },
  ]);
});

it('keeps one row for coins where both ways cost the same, and none where the rate isn’t known', () => {
  expect(ratesOf([coin('SOL-USDC')], { trade: '0', sale: '0' }, OWN).map((one) => one.name)).toEqual(['Coins to own']);
  expect(ratesOf([coin('SOL-USDC')], { trade: '0.00005', sale: '0.001' })).toEqual([]);
  expect(ratesOf([coin('SOL-USDC', { feeTerms: UNKNOWN })], { trade: '0.00005', sale: '0.001' }, OWN)).toEqual([]);
});

// Catches: a sale listed at a price nobody set, or the coin's purchase gone from the list with it.
it('lists no sale while our fee on one isn’t set', () => {
  expect(ratesOf([coin('SOL-USDC')], { trade: '0.00005', sale: null }, OWN).map((one) => one.name)).toEqual(['Buying a coin']);
});
