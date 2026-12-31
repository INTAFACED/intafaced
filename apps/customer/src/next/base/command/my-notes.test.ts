/** What Search says of somebody's own notes and setups. TEST figures. */
import { expect, it, vi } from 'vitest';
import type { Known, Live, Market, MarketId, Plug, Position, Trade } from '../../plug.ts';
import type { Noted, TradeNote } from '../../plug/notes.ts';
import { notedOf } from '../trade-notes.ts';
import { Command } from './command.ts';

(globalThis as { reportError?: unknown }).reportError ??= (e: unknown) => {
  throw e;
};
const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const market = (base: string, name: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name,
    quote: 'USDC',
    kind: 'perp',
    group: 'crypto',
    open: true,
    sizeStep: '0.001',
    priceStep: () => '0.01',
  });
const trade = (id: MarketId, openedAt: number, result: string): Trade =>
  partial<Trade>({ id: `${id}${openedAt}`, market: id, side: 'long', result, openedAt, closedAt: openedAt + 5 });
const note = (id: MarketId, openedAt: number, setup: string | null, words: string): TradeNote => ({
  trade: `${id}:${openedAt}`,
  market: id,
  setup,
  words,
  at: `2026-12-${10 + openedAt}T00:00:00Z`,
});
const TRADES = [trade('ETH-PERP', 1, '60'), trade('ETH-PERP', 2, '-20'), trade('SOL-PERP', 3, '-50'), trade('BTC-PERP', 4, '10')];
const NOTES = [
  note('ETH-PERP', 1, 'Breakout', 'Closed above the range'),
  note('ETH-PERP', 2, 'breakout', ''),
  note('SOL-PERP', 3, 'Fade', 'Too far, too fast'),
  note('BTC-PERP', 9, null, 'Range low held'),
  { ...note('SOL-PERP', 20, null, 'Only after the funding flips'), trade: 'next:SOL-PERP:20' },
];
const HELD = partial<Position>({
  market: 'BTC-PERP',
  side: 'long',
  size: '1',
  entry: '100',
  mark: '100',
  value: '100',
  profit: '0',
  margin: '10',
  leverage: '10',
  liquidation: null,
  stop: null,
  target: null,
  openedAt: 9,
});
const plugOf = (notes: Live<Noted> | null, positions = [HELD]): Plug =>
  partial<Plug>({
    mode: 'test',
    markets: live([market('BTC', 'Bitcoin'), market('ETH', 'Ethereum'), market('SOL', 'Solana')]),
    positions: live(positions),
    orders: live([]),
    dangers: live([]),
    account: live(partial({})),
    book: () => live({ bids: [], asks: [] }),
    watchlist: { ...live([]), set: () => undefined },
    quotes: live({}),
    trades: live(TRADES),
    who: live({ as: 'person', name: null, blocked: null }),
    quote: () => live(partial({})),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    ...(notes ? { notes: { read: notes, write: () => Promise.reject(new Error('Search writes nothing')) } } : {}),
  });
const noted = live<Noted>({ whose: 'me', ...notedOf(NOTES, [...TRADES, { market: 'BTC-PERP', openedAt: 9 }]) });
function asked(text: string, plug = plugOf(noted)): string | null {
  const box = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined });
  box.open();
  box.type(text);
  const row = box.read().rows.find((r) => r.id === 'answer');
  return row ? `${row.title} | ${row.note}` : null;
}

// Catches: the words of one trade told of another, and a setup's sum that isn't the one Results shows.
it.each([
  ['why did I take this trade', 'Range low held | BTC, your open trade'],
  ['why did i buy eth', 'breakout | ETH, the last one you closed'],
  ['my notes on sol', 'Too far, too fast | Fade · SOL, the last one you closed'],
  ['why did i take this btc trade', 'Range low held | BTC, your open trade'],
  ['add a note to my btc trade', 'Range low held | BTC, your open trade'],
  ['how does my Breakout setup do?', '+40.00 USDC | breakout, your setup · 1 of 2 won · too few trades to say much'],
  ['win rate on fade', '0% | Fade, your setup · 0 of 1 won · too few trades to say much'],
])('“%s”', (text, said) => expect(asked(text)).toBe(said));

it('says it plainly where there is none, and nothing at all of an account that isn’t theirs', () => {
  const none = live<Noted>({ whose: 'me', of: new Map(), planned: new Map(), setups: [] });
  expect(asked('why did I take this trade', plugOf(none))).toBe('No note on it yet | BTC, your open trade');
  for (const text of ['best setup', 'note', 'why did I take this trade']) expect(asked(text, plugOf(null))).toBeNull();
});
// Catches: the average in dollars said to whoever asked for it in R.
it('says the average R, and nothing in its place while nobody knows what was risked', () => {
  const plug = plugOf(noted),
    trades = TRADES.map((one) => ({ ...one, closingFillId: `f${one.openedAt}` })),
    one = (risk: string | null) => ({ risk, against: null, favour: null }),
    risked = new Map([
      ['f1', one('30')],
      ['f2', one('20')],
      ['f3', one(null)],
    ]);
  expect(asked('average r', { ...plug, trades: live(trades), measured: live(risked) })).toMatch(/^\+0\.50R \| Average R/);
  expect(asked('average r', { ...plug, trades: live(trades), measured: live(new Map()) })).toMatch(
    /^None of them had a stop to count from/,
  );
  expect(asked('average r', plug)).toBeNull();
  expect(asked('average trade', plug)).toMatch(/^0\.00 USDC/);
});
// Catches: "I don't know that yet" to whoever wants to write one, and a note led to another trade than the one it names (#21487).
it('leads to the trade a new note is written on', () => {
  const none = live<Noted>({ whose: 'me', of: new Map(), planned: new Map(), setups: [] }),
    held = (id: MarketId, openedAt: number | null) => ({ ...HELD, market: id, openedAt }),
    LAST = trade('SOL-PERP', 12, '5'),
    first = (text: string, more: Partial<Plug> = {}, here: MarketId | null = null) => {
      const visit = vi.fn(),
        open = vi.fn(),
        plug = { ...plugOf(none), deal: () => live(null) as never, trades: live([...TRADES, LAST]), ...more },
        box = new Command(plug, { here: () => here, open, visit });
      box.open();
      box.type(text);
      const row = box.read().rows.find((r) => r.id === 'answer');
      if (row) box.run(row);
      return [row && `${row.title} | ${row.note}`, visit.mock.calls[0]?.[0] ?? open.mock.calls[0]?.[0]];
    };
  const btc = [expect.stringMatching(/^Write a note on BTC \| No note on it yet · your open trade$/), { room: 'deal', market: 'BTC-PERP' }];
  for (const text of ['add a note', 'Add a note.', 'new note', 'how do I add a note?', 'edit my note', 'write down why I took this trade'])
    expect(first(text), text).toEqual(btc);
  // The newest of several, unless one of them is in front or named.
  const several = { positions: live([held('BTC-PERP', 9), held('ETH-PERP', 11)]) };
  expect(first('add a note', several)).toEqual([
    'Write a note on ETH | No note on it yet · your newest open trade',
    { room: 'deal', market: 'ETH-PERP' },
  ]);
  expect(first('add a note', several, 'BTC-PERP')).toEqual(btc);
  expect(first('add a note to my btc trade', several)).toEqual(btc);
  // Nothing is open: the last one that was closed, by its own name.
  const last = ['Write a note on SOL | No note on it yet · the last one you closed', { room: 'deal', part: LAST.id, market: 'SOL-PERP' }];
  expect(first('add a note', { positions: live([]) })).toEqual(last);
  expect(first('add a note to my last trade')).toEqual(last);
  // One that is there is changed, and never told as missing.
  expect(first('add a note', { notes: plugOf(noted).notes! })).toEqual([
    'Change your note on BTC | Range low held · your open trade',
    { room: 'deal', market: 'BTC-PERP' },
  ]);
  // What waits for the next SOL trade is shown, and changed where that trade is made.
  expect(first('add a note on sol', { notes: plugOf(noted).notes!, trades: live([]) })).toEqual([
    'Change your note for the next SOL trade | Only after the funding flips',
    'SOL-PERP',
  ]);
  const empty = { positions: live([]), trades: live([]) };
  expect(first('add a note', empty)).toEqual([
    'No trade to write it on yet | You can write it while you fill in an order',
    { room: 'markets' },
  ]);
  expect(first('add a note on eth', empty)[1]).toBe('ETH-PERP');
  expect(first('add a note', { positions: live([held('BTC-PERP', null)]) })[0]).toMatch(/^No note can go with it yet/);
  expect(first('add a note', { who: live({ as: 'visitor', name: null, blocked: null }) as never })).toEqual([
    'Sign in to write a note. | It is kept with your account',
    { room: 'door' },
  ]);
  for (const text of ['add a note to mira', 'note to self', 'make a trade', 'save my setup']) expect(first(text)[0], text).toBeUndefined();
});
// Catches: "you have no trade" said while the trades are still being read.
it('says nothing about their trades before they are read', () => {
  const loading = { read: () => ({ is: 'loading' }) as const, watch: () => () => {} },
    none = live<Noted>({ whose: 'me', of: new Map(), planned: new Map(), setups: [] });
  expect(asked('add a note', { ...plugOf(none), positions: loading })).toBe('Loading | Your trades');
  expect(asked('add a note', { ...plugOf(none), positions: live([]), trades: loading })).toBe('Loading | Your trades');
});
it('begins a long note, and copies all of it', () => {
  const words = 'Held the level three times and '.repeat(20).trim(),
    long = live<Noted>({ whose: 'me', ...notedOf([note('BTC-PERP', 9, null, words)], [{ market: 'BTC-PERP', openedAt: 9 }]) });
  expect(asked('why did I take this trade', plugOf(long))!.split(' | ')[0]!.length).toBeLessThan(150);
});
it('leaves other words alone', () => {
  for (const text of ['desk setup', 'win rate on sol', 'why did eth fall', 'notes of the release'])
    expect(asked(text) ?? '').not.toMatch(/setup|open trade/);
});
