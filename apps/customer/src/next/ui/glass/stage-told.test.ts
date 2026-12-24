/** A figure that nobody knows right now is never told as zero. */
import { expect, it } from 'vitest';
import type { Asset, Board, Figures, Found, MarketsPart } from '../../plug/markets.ts';
import type { Day, Money } from '../../plug/money.ts';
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

// Catches: "You never traded Bitcoin" and "you made $0 in all" to somebody whose trades ended more than seven days ago: the list of single trades holds only
// the last seven, and the first version of these answers took it for all there is.
it('answers for a longer time from everything that was booked, never from the seven days of single trades', () => {
  const old = Date.now() - 40 * 86_400_000,
    booked = partial<Day>({
      at: old,
      closed: '-20',
      funding: '-0.5',
      fees: '-0.25',
      booked: '-20.75',
      won: 0,
      lost: 1,
      markets: [{ market: 'BTC-PERP', booked: '-20.75' }],
    }),
    plug: Plug = { ...plugWith('5000', {}), money: partial<Money>({ people: live([]), places: live([]), days: () => live([booked]) }) };
  expect(title(plug, 'how much did i make on btc')).toBe('Your BTC trades lost $20.75 in all');
  expect(title(plug, 'win rate')).toBe('You won 0 of 1 trade');
  expect(title(plug, 'which coin lost me most')).toBe('BTC cost you most: −$20.75');
  expect(title(plug, 'what did i lose on btc today')).toBe('Nothing was booked on BTC today');
  expect(title(plug, 'worst trade in 60 days')).toBe('One by one, trades are known here for 7 days only');
  expect(title(plug, 'worst trade')).toBe('No trade from the last 7 days ended');
  expect(title(plugWith('5000', {}), 'how much did i make on btc')).toBe('Your past trades can’t be read right now');
});

// Catches: "move everything to wallet" and "sell my best coin" answered with the coin that moved most, first in the list and on Enter, so that the transfer or
// the form that was asked for never opens.
it('never answers something to do with a figure', () => {
  const plug: Plug = {
    ...plugWith('5000', {}),
    daily: partial<MarketsPart>({
      find: () => [],
      asset: () => live(asset),
      assets: live([asset]),
      board: live(partial<Board>({ groups: [], rows: { BTC: partial<Figures>({ day: '0.05', counts: true }) } })),
    }),
  };
  expect(title(plug, 'which coin moved most')).toBe('Bitcoin moved most today');
  for (const does of [
    'move everything to wallet',
    'can you move everything to my wallet',
    'sell my best coin',
    'short the worst coin',
    'buy the top coin',
  ])
    for (const known of [true, false]) expect(asked(plug, does, known)?.title ?? null, does).toBeNull();
});
