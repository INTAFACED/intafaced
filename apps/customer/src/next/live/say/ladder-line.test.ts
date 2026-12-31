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
  ['scale into eth 3000 3 orders from 90 to 95 stop 85', { market: 'ETH-PERP', side: 'long', count: 3, from: '90', to: '95', stop: '85' }],
  [
    'buy ladder btc 3000 from 90 to 95 4 orders no stop',
    { market: 'BTC-PERP', side: 'long', count: 4, from: '90', to: '95', stop: 'none' },
  ],
  ['short ladder eth $3,000 5 orders 105 to 110 stop 115', { market: 'ETH-PERP', side: 'short', count: 5, stop: '115' }],
  // More of what is open is more of that side.
  ['scale into sol 3000 3 orders from 105 to 110 stop 115', { market: 'SOL-PERP', side: 'short', count: 3 }],
])('“%s” is that and nothing more', (line, want) => {
  expect(read(line)).toMatchObject({ do: 'ladder', size: { in: 'quote', amount: '3000' }, target: 'none', ...want });
});
it.each([
  ['scale into eth 3 orders', /how much/i],
  ['ladder btc 3000 from 90 to 95 4 orders', /buy or sell/i],
  ['buy ladder btc 3000 from 90 to 95', /how many orders/i],
  ['scale into eth 3000 3 orders', /from|between|which prices/i],
  ['scale into eth 3000 3 orders from 90 to 95', /stop/i],
  ['buy ladder btc 3000 from 90 to 95 40 orders no stop', /2 to 10/i],
])('“%s” asks for the one thing that is missing', (line, asks) => {
  expect(read(line)).toMatch(asks);
});
