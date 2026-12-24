/** A figure that nobody knows right now is never told as zero. */
import { expect, it } from 'vitest';
import type { Asset, MarketsPart, Found } from '../../plug/markets.ts';
import type { Account, Holding, Live, Market, Plug, Quote } from '../../plug.ts';
import { asked } from './asked.tsx';

const partial = <T>(one: Partial<T>): T => one as T,
  live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const BTC = partial<Market>({
    id: 'BTC-PERP',
    base: 'BTC',
    quote: 'USDC',
    name: 'Bitcoin',
    kind: 'perp',
    group: 'crypto',
    open: true,
    priceStep: () => '1',
  }),
  asset = partial<Asset>({
    id: 'BTC',
    symbol: 'BTC',
    name: 'Bitcoin',
    group: 'crypto',
    main: 'BTC-PERP',
    markets: ['BTC-PERP'],
    about: null,
  });
const plugWith = (value: string | null, quote: Partial<Quote>): Plug =>
  partial<Plug>({
    markets: live([BTC]),
    positions: live([]),
    orders: live([]),
    trades: live([]),
    account: live(partial<Account>({ equity: '100', free: '100', today: null })),
    holdings: live([
      partial<Holding>({ asset: 'BTC', name: 'Bitcoin', where: 'wallet', amount: '0.00000012', price: null, value, day: null }),
    ]),
    quotes: live({}),
    quote: () => live(partial<Quote>({ mark: '50000', change24h: null, ...quote })),
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
    daily: partial<MarketsPart>({
      find: (w: string) => (/^(btc|bitcoin)$/i.test(w) ? [partial<Found>({ asset })] : []),
      asset: () => live(asset),
      assets: live([asset]),
    }),
  });
const title = (plug: Plug, text: string): string => asked(plug, text, false)?.title ?? 'no answer';

// Catches: "You own 0.1 BTC, worth $0.00" and "Bitcoin is up – today" while a price or a day's change is missing: somebody would take it for a loss or a
// gain, and types can't tell a missing figure from none once it went through a sum.
it('says that a figure is missing instead of counting it as nothing', () => {
  const dark = plugWith(null, {});
  expect(title(dark, 'how much btc do i have')).toBe('You own 0.00000012 BTC. What it is worth isn’t known now');
  expect(title(dark, 'what if btc drops 20%')).toBe('What that does to your BTC can’t be counted right now');
  expect(title(dark, 'is btc up today')).toBe('How Bitcoin moved today isn’t known now');
  expect(title(dark, 'how much money do i have')).toBe('You have $100.00 in trading. The rest isn’t known now');
});
it('tells the same figures when they are known', () => {
  const lit = plugWith('5000', { change24h: '0.0123' });
  expect(title(lit, 'how much btc do i have')).toBe('You own 0.00000012 BTC, worth $5,000.00');
  expect(title(lit, 'what if btc drops 20%')).toBe('If Bitcoin falls 20%, you lose $1,000.00');
  expect(title(lit, 'is btc up today')).toBe('Bitcoin is up 1.23% today');
});
