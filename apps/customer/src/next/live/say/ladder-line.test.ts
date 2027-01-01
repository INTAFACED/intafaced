/** Several orders in one line. Every figure is TEST money. */
import { expect, it } from 'vitest';
import type { Known, Live } from '../../plug';
import { createSay, type SayDeps } from './index.ts';

const partial = <T>(some: { readonly [K in keyof T]?: unknown }): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const market = (base: string, name: string) => ({
  id: `${base}-PERP`,
  base,
  name,
  quote: 'USDC',
  open: true,
  closed: null,
  kind: 'perp',
  group: 'crypto',
  maxLeverage: 20,
  sizeStep: '0.001',
  priceStep: () => '0.01',
  minValue: '10',
});
const at = { mark: '100', bid: '100', ask: '100' };
const say = createSay(
  partial<SayDeps>({
    markets: live([market('BTC', 'Bitcoin'), market('ETH', 'Ethereum'), market('SOL', 'Solana')]),
    quotes: live({ 'BTC-PERP': at, 'ETH-PERP': at, 'SOL-PERP': at }),
    account: live({ equity: '10000', free: '8000' }),
    positions: live([
      {
        market: 'SOL-PERP',
        side: 'short',
        size: '10',
        entry: '98',
        mark: '100',
        value: '1000',
        profit: '-20',
        margin: '200',
        leverage: '5',
        marginMode: 'cross',
        stop: null,
        target: null,
        guardsRead: 'known',
      },
    ]),
    orders: live([]),
    holdings: live([]),
    watchlist: live([]),
    setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
    lastRisk: () => null,
  }),
);
const read = (line: string, here: string | null = 'BTC-PERP') => {
  const { draft, problems } = say(line, here);
  return draft ?? problems.map((p) => p.words).join(' ');
};

// Catches: several orders with a side, a sum, a count or a stop nobody said.
it.each([
  ['scale into eth $3000 3 orders from 90 to 95 stop 85', { market: 'ETH-PERP', side: 'long', count: 3, from: '90', to: '95', stop: '85' }],
  [
    'buy ladder btc 3000 usd from 90 to 95 4 orders no stop',
    { market: 'BTC-PERP', side: 'long', count: 4, from: '90', to: '95', stop: 'none' },
  ],
  ['short ladder eth $3,000 5 orders 105 to 110 stop 115', { market: 'ETH-PERP', side: 'short', count: 5, stop: '115' }],
  // Nobody has to know a word for it.
  ['buy eth $3000 in 3 steps from 95 to 90 stop 85', { market: 'ETH-PERP', side: 'long', count: 3, from: '95', to: '90', stop: '85' }],
  [
    'buy eth $3000 in 3 tranches between 95 and 90 stop 85',
    { market: 'ETH-PERP', side: 'long', count: 3, from: '95', to: '90', stop: '85' },
  ],
  ['short eth $3000 from 105 to 110 in five orders stop 115', { market: 'ETH-PERP', side: 'short', count: 5, from: '105', to: '110' }],
  // More of what is open is more of that side.
  ['scale into sol $3000 3 orders from 105 to 110 stop 115', { market: 'SOL-PERP', side: 'short', count: 3 }],
])('“%s” is that and nothing more', (line, want) => {
  expect(read(line)).toMatchObject({ do: 'ladder', size: { in: 'quote', amount: '3000' }, target: 'none', ...want });
});
it.each([
  ['scale into eth 3 orders', /how much/i],
  ['ladder btc 3000 from 90 to 95 4 orders', /buy or sell/i],
  ['buy ladder btc 3000 from 90 to 95', /how many orders/i],
  ['scale into eth $3000 3 orders', /from|between|which prices/i],
  ['scale into eth $3000 3 orders from 90 to 95', /stop/i],
  ['buy ladder btc $3000 from 90 to 95 40 orders no stop', /2 to 10/i],
  // The 3 was a second size (project-state#6018).
  ['buy eth $3000 in 3 steps', /from which price/i],
  ['buy eth in three tranches', /how much/i],
  ['short eth $3000 in 3 steps stop 115', /from which price/i],
])('“%s” asks for the one thing that is missing', (line, asks) => {
  expect(read(line)).toMatch(asks);
});
// Catches: a stop reckoned from the market (100) that lies before the last order, which the review refuses.
it.each([
  ['buy eth $600 in 3 steps from 96 to 90', { side: 'long', from: '96', to: '90', stop: '88.2' }],
  ['buy eth $600 in 3 steps from 90 to 96', { side: 'long', from: '90', to: '96', stop: '88.2' }],
  ['short eth $600 in 3 steps from 104 to 110', { side: 'short', from: '104', to: '110', stop: '112.2' }],
])('the stop offered for “%s” lies beyond its last order', (line, want) => {
  const { draft, next } = say(line, null);
  expect(draft).toBeNull();
  expect(next?.map((one) => read(one))).toMatchObject([
    { do: 'ladder', ...want },
    { do: 'ladder', stop: 'none' },
  ]);
});
// Catches: coins read as dollars or the other way round. 5,000 of a cheap coin would be an order many times the one that was meant.
it.each(['buy ladder eth 20 3 orders from 90 to 95 stop 85', 'buy ladder 20 eth 3 orders from 90 to 95 stop 85'])(
  'asks whether the number in “%s” is dollars or coins, and either answer goes on',
  (line) => {
    const { draft, problems, next } = say(line, null);
    expect([draft, problems[0]?.words]).toEqual([null, 'Dollars or coins? $20, or 20 ETH ($2,000).']);
    expect(next?.map((one) => read(one))).toMatchObject([
      { do: 'ladder', market: 'ETH-PERP', size: { in: 'quote', amount: '20' } },
      { do: 'ladder', market: 'ETH-PERP', size: { in: 'base', amount: '20' } },
    ]);
  },
);
it('puts nothing in place of a number that stands twice', () => {
  expect(say('buy ladder eth 90 3 orders from 90 to 95 stop 85', null).next).toEqual([]);
});
// Catches: somebody who wants to get out of a trade in steps, and gets a new one the other way.
it.each(['sell my eth $3000 in 3 steps from 105 to 110 stop 115', 'sell eth $3000 in 3 steps from 105 to 110 stop 115'])(
  '“%s” is no ladder into a new trade',
  (line) => {
    expect(say(line, 'BTC-PERP').draft).toBeNull();
  },
);
