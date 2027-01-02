/** The plain name of a well-known thing opens the market everybody means. Markets, places and volumes as the exchange had them on 28 December 2026. */
import { expect, it } from 'vitest';
import type { Account, Holding, Live, Market, Plug, Position, Quote } from '../../plug.ts';
import { assetsOf, find } from '../../live/markets/assets.ts';
import * as said from '../../live/markets/said.ts';
import { Command } from './command.ts';

type Daily = NonNullable<Plug['daily']>;
const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const market = (id: string, name: string | null, group: Market['group'] = 'crypto'): Market =>
  partial<Market>({
    id,
    base: id.replace(/^.*:/, '').replace(/-.*$/, ''),
    quote: 'USDC',
    name,
    kind: id.endsWith('-PERP') ? 'perp' : 'spot',
    group,
    open: true,
    sizeStep: '0.01',
    priceStep: () => '0.1',
  });
// The market that everybody means never stands first here, so that the order of the list can't be what finds it.
const LISTED: readonly [Market, mark: string, volume24h: string][] = [
  [market('BTC-USDC', 'Bitcoin'), '48410', '60000000'],
  [market('BTC-PERP', 'Bitcoin'), '48406', '2492831139'],
  [market('PAXG-PERP', 'PAX Gold'), '3568.3', '797676'],
  [market('io:NVDA-PERP', 'NVIDIA', 'stock'), '139.86', '5026829'],
  [market('xyz:NVDA-PERP', 'NVIDIA', 'stock'), '139.92', '59934145'],
  [market('io:TSLA-PERP', 'Tesla', 'stock'), '389.62', '140863'],
  // The name is ours alone: the exchange gives none.
  [market('xyz:TSLA-PERP', null, 'stock'), '389.45', '4157414'],
  [market('io:AAPL-PERP', 'Apple', 'stock'), '346.09', '139701'],
  [market('xyz:AAPL-PERP', 'Apple', 'stock'), '346.11', '5608568'],
  [market('xyz:GOLD-PERP', 'Gold', 'metal'), '3590.6', '14800636'],
  // And here the name stands in our own list alone, and not with the market.
  [market('io:SSI-PERP', null, 'stock'), '61.2', '90311'],
];
const quotes = Object.fromEntries(LISTED.map(([m, mark, volume24h]) => [m.id, partial<Quote>({ mark, volume24h })]));
const markets = LISTED.map(([m]) => m);
const assets = assetsOf(markets, quotes, new Map(), new Set());

function typing(text: string, more: Partial<Plug> = {}, here: string | null = null) {
  const opened: string[] = [],
    plug = partial<Plug>({
      mode: 'test',
      markets: live(markets),
      positions: live<Position[]>([]),
      holdings: live<Holding[]>([]),
      orders: live([]),
      dangers: live([]),
      trades: live([]) as never,
      watchlist: { ...live(['BTC-PERP']), set: () => undefined },
      quotes: live(quotes),
      account: live(partial<Account>({})),
      who: live({ as: 'visitor', name: null, blocked: null }) as Plug['who'],
      quote: (id) => live(quotes[id]!),
      book: () => live({ bids: [], asks: [] }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      daily: partial<Daily>({
        find: (t, most = 8) => find(assets, t, most, said),
        alerts: partial<Daily['alerts']>({
          ...(live({ list: [], watched: 'always' }) as never as Daily['alerts']),
          ways: live([]) as never,
        }),
        lists: partial<Daily['lists']>(live([])),
        inbox: partial<Daily['inbox']>(live({ list: [], unread: 0 })),
      }),
      ...more,
    }),
    // Nothing chosen before is remembered from one line to the next.
    c = new Command(
      plug,
      { here: () => here, open: (id) => void opened.push(id) },
      { shelf: { ...live({ uses: {}, words: [], recent: [] }), set: () => undefined } },
    );
  c.open();
  c.type(text);
  const rows = c.read().rows,
    first = rows[0];
  c.run(first);
  return { first: first?.id, rows: rows.map((r) => r.id), opened };
}
const MEANT = [
  ['gold', 'xyz:GOLD-PERP'],
  ['nvidia', 'xyz:NVDA-PERP'],
  ['tesla', 'xyz:TSLA-PERP'],
  ['apple', 'xyz:AAPL-PERP'],
  ['bitcoin', 'BTC-PERP'],
] as const;

// Catches: PAX Gold for "gold", and of several NVIDIAs the one that hardly trades (#19817).
it.each(MEANT)('"%s" and Enter opens %s, also from another market', (text, id) => {
  for (const here of [null, 'PAXG-PERP', 'io:NVDA-PERP', 'BTC-USDC'])
    expect(typing(text, {}, here), `${here}`).toMatchObject({ first: `market:${id}`, opened: [id] });
});

it('one that they watch or hold comes before the most traded one of the same thing', () => {
  const watching = { watchlist: { ...live(['io:NVDA-PERP']), set: () => undefined } };
  expect(typing('nvidia', watching).opened).toEqual(['io:NVDA-PERP']);
  const position = partial<Position>({ market: 'io:TSLA-PERP', side: 'long', size: '1', value: '389', profit: '1', leverage: '2' });
  expect(typing('tesla', { positions: live([position]) }).opened).toEqual(['io:TSLA-PERP']);
  const coin = partial<Holding>({ asset: 'BTC', name: 'Bitcoin', amount: '1', value: '48410', where: 'trading' });
  expect(typing('bitcoin', { holdings: live([coin]), watchlist: { ...live([]), set: () => undefined } }).opened).toEqual(['BTC-USDC']);
});

it.each([
  ['paxg', 'PAXG-PERP'],
  ['xau', 'xyz:GOLD-PERP'],
  ['btc', 'BTC-PERP'],
  ['nvda', 'xyz:NVDA-PERP'],
  ['tsla', 'xyz:TSLA-PERP'],
  ['aapl', 'xyz:AAPL-PERP'],
] as const)('"%s" still finds %s', (text, id) => {
  expect(typing(text).first).toBe(`market:${id}`);
});
it('"btc coin" still lists the coin beside its future', () => {
  expect(typing('btc coin').rows).toEqual(['market:BTC-PERP', 'market:BTC-USDC']);
});

// Catches: "Yes. You have no open trades" for a company whose name has "safe" in it (#23421).
const asking = { lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live([]) as never }) };
it.each(['Safe Superintelligence', 'safe superintelligence', 'ssi'])('"%s" and Enter opens its market, no answer', (text) => {
  expect(typing(text, asking)).toMatchObject({ first: 'market:io:SSI-PERP', opened: ['io:SSI-PERP'] });
});
it.each(['am I safe?', 'am i safe', 'safe?'])('"%s" is still a question', (text) => {
  expect(typing(text, asking)).toMatchObject({ first: 'question', opened: [] });
});
