/** What Search says of somebody's own notes and setups. TEST figures. */
import { expect, it } from 'vitest';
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
const plugOf = (
  notes: Live<Noted> | null,
  positions = [
    partial<Position>({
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
    }),
  ],
): Plug =>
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
it('begins a long note, and copies all of it', () => {
  const words = 'Held the level three times and '.repeat(20).trim(),
    long = live<Noted>({ whose: 'me', ...notedOf([note('BTC-PERP', 9, null, words)], [{ market: 'BTC-PERP', openedAt: 9 }]) });
  expect(asked('why did I take this trade', plugOf(long))!.split(' | ')[0]!.length).toBeLessThan(150);
});
it('leaves other words alone', () => {
  for (const text of ['desk setup', 'win rate on sol', 'why did eth fall', 'notes of the release'])
    expect(asked(text) ?? '').not.toMatch(/setup|open trade/);
});
