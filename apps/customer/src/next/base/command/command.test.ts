/** What Enter opens is what was typed, never what the line before it meant. */
import { afterEach, expect, it, vi } from 'vitest';
import type { Account, Draft, Live, Market, Plug, Quote } from '../../plug.ts';
import { Command } from './command.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const ETH = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', name: 'Ethereum', kind: 'perp', group: 'crypto', open: true });
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const DRAFTS: Record<string, Draft> = {
  'close half': { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
  'stop to entry': { do: 'protect', market: 'ETH-PERP', stop: 'entry', target: 'keep' },
};
const plug = partial<Plug>({
  mode: 'test',
  markets: live([ETH]),
  positions: live([]),
  orders: live([]),
  dangers: live([]),
  watchlist: { ...live([]), set: () => undefined },
  quotes: live({}),
  account: live(partial<Account>({})),
  who: live({ as: 'person', name: null, blocked: null }),
  quote: () => live(partial<Quote>({})),
  book: () => live({ bids: [], asks: [] }),
  say: (line) => {
    if (line === 'stop to nowhere') throw new Error('a line nobody can read');
    return { draft: DRAFTS[line] ?? null, parts: [], problems: [], next: [] };
  },
});

afterEach(() => vi.unstubAllGlobals());

// Catches: ⌘K keeping the trade of the line before under new words, so that Enter reviews a close for somebody who typed a stop (#17270);
// a stop of 'entry' is a string like every price, so types let it through, and the reader's own tests never draw a row.
it('shows the typed line first, and no older trade under a line that can’t be read', () => {
  const told = vi.fn();
  vi.stubGlobal('reportError', told);
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  box.type('close half');
  expect(box.read().rows[0]).toMatchObject({ id: 'line', title: 'Close half of ETH' });
  box.type('stop to entry');
  expect(box.read().rows[0]).toMatchObject({ id: 'line', title: 'Protect ETH', note: 'stop to entry' });
  expect(told).not.toHaveBeenCalled();

  box.type('stop to nowhere');
  expect(box.read()).toMatchObject({ text: 'stop to nowhere', rows: [], at: -1 });
  expect(told).toHaveBeenCalledTimes(1);
});

// Catches: a market that is on the watchlist and among the most traded standing twice under Markets before a letter is typed (#17278);
// both rows are right by themselves, so only the whole list shows it.
it('lists each market once before a letter is typed', () => {
  const markets = ['ETH', 'BTC', 'SOL', 'XRP'].map((base) => partial<Market>({ ...ETH, id: `${base}-PERP`, base, name: base }));
  const quotes = Object.fromEntries(markets.map((m, i) => [m.id, partial<Quote>({ volume24h: String(9 - i) })]));
  const box = new Command(
    {
      ...plug,
      markets: live(markets),
      quotes: live(quotes),
      watchlist: { ...live(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']), set: () => undefined },
    },
    { here: () => 'ETH-PERP', open: () => undefined },
  );
  box.open();
  const listed = box
    .read()
    .groups.find((g) => g.title === 'Markets')
    ?.rows.map((r) => r.id);
  expect(listed).toEqual(['market:BTC-PERP', 'market:SOL-PERP', 'market:XRP-PERP']);
});
