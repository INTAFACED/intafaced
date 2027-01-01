/** An entry that waits for a breakout, said in one line of Search. The sentence is read by the reader of every other line. TEST figures. */
import { describe, expect, it, vi } from 'vitest';
import { readWait } from '../../live/waits/read.ts';
import { mul, ONE, parse } from '../../live/say/seen.ts';
import type { Draft, Known, Live, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import { Command } from './command.ts';
import * as reader from './stop-entry.ts';

(globalThis as { reportError?: unknown }).reportError ??= (e: unknown) => {
  throw e;
};
const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const PRICES: Readonly<Record<string, string>> = { 'BTC-PERP': '50000', 'ETH-PERP': '2000', 'ETH-USDC': '2000' };
const markets = Object.keys(PRICES).map((id) =>
  partial<Market>({
    id,
    base: id.split('-')[0]!,
    name: id.startsWith('BTC') ? 'Bitcoin' : 'Ethereum',
    quote: 'USDC',
    kind: id.endsWith('-PERP') ? 'perp' : 'spot',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: id.endsWith('-PERP') ? 40 : null,
    sizeStep: '0.00001',
    priceStep: () => (id.startsWith('BTC') ? '1' : '0.1'),
    minValue: '10',
  }),
);
const sized = (draft: Draft): Partial<Preview> =>
  draft.do === 'open' && draft.size.in === 'quote' ? { size: '0.01', ownIfStop: '-26.251' } : { size: '0.01' };
function plugOf({ offers = true, held = null as 'long' | 'short' | null } = {}): Plug {
  const look = {
    market: (id: string) => markets.find((one) => one.id === id) ?? null,
    mark: (id: string) => (PRICES[id] ? parse(PRICES[id]) : null),
    best: (id: string) => ({ bid: parse(PRICES[id]!), ask: parse(PRICES[id]!) }),
  };
  const pos = held
    ? [
        {
          market: 'BTC-PERP',
          dir: held === 'long' ? 1 : -1,
          size: ONE,
          cost: mul(ONE, parse('49000')),
          lev: ONE,
          iso: null,
          stop: null,
          target: null,
        },
      ]
    : [];
  return partial<Plug>({
    mode: 'test',
    markets: live(markets),
    positions: live(held ? [partial<Position>({ market: 'BTC-PERP', side: held, size: '1', mark: '50000', entry: '49000' })] : []),
    orders: live([]),
    dangers: live([]),
    account: live(partial({})),
    book: () => live({ bids: [], asks: [] }),
    watchlist: { ...live([]), set: () => undefined },
    quotes: live({}),
    trades: live([]),
    stopEntries: { ...live(offers), reader: () => reader },
    who: live({ as: 'person', name: null, blocked: null }),
    quote: (id: string) => live(partial<Quote>({ mark: PRICES[id]! })),
    preview: (draft: Draft) => partial<Preview>({ problems: [], ...sized(draft) }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    waits: {
      ...live([]),
      look: (line: string, here: string | null) =>
        readWait(
          {
            mine: {
              pos,
              unread: false,
              old: false,
              coins: [],
              orders: [],
              watch: [],
              setting: () => ({ lev: ONE, mode: 'cross' }),
              lastRisk: null,
              money: { equity: parse('10000'), free: () => parse('10000') },
            } as never,
            look,
            all: markets,
            now: Date.parse('2026-12-13T10:20:00.000Z'),
            at: (draft: Draft) => partial<Preview>({ problems: [], ...sized(draft) }),
          },
          line,
          here,
        ),
      make: vi.fn(),
      drop: vi.fn(),
      change: vi.fn(),
    } as never,
    daily: partial<NonNullable<Plug['daily']>>({
      find: () => [],
      alerts: { ...live([]), ways: live([]), look: () => ({ way: 'up', away: '0', problem: null }) } as never,
      lists: live([]) as never,
      inbox: live([]) as never,
    }),
  });
}
function typed(text: string, plug = plugOf()) {
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  box.type(text);
  return box.read().rows;
}
const asked = (row: { acts?: readonly { do: unknown }[] } | undefined): Record<string, unknown> | null => {
  const act = row?.acts?.[0]?.do as { to: string; draft?: Record<string, unknown> } | undefined;
  return act?.to === 'review' ? act.draft! : null;
};
const ids = (rows: readonly { id: string }[]) => rows.map((x) => x.id).filter((id) => id === 'stop-entry' || id === 'wait');

describe('a breakout in one line of Search', () => {
  // Catches: a trade at once, a size or a stop counted from the price of now, and a price taken for an amount.
  it.each([
    ['buy stop btc 52000 $1000 stop 2%', 'long', '52000', { in: 'quote', amount: '1000' }, '50960'],
    ['buy stop btc $1000 at 52000 stop 51000', 'long', '52000', { in: 'quote', amount: '1000' }, '51000'],
    ['buy stop 0.1 btc 52000 stop 51000', 'long', '52000', { in: 'base', amount: '0.1' }, '51000'],
    ['buy stop btc 52k 1000 stop 2%', 'long', '52000', { in: 'quote', amount: '1000' }, '50960'],
    ['stop buy btc 52,000 $1000 stop 2%', 'long', '52000', { in: 'quote', amount: '1000' }, '50960'],
    ['stop entry btc 52000 $1000 stop 2%', 'long', '52000', { in: 'quote', amount: '1000' }, '50960'],
    ['stop entry btc 48000 $1000 stop 2%', 'short', '48000', { in: 'quote', amount: '1000' }, '48960'],
    ['sell stop btc 48000 $1000 stop 2%', 'short', '48000', { in: 'quote', amount: '1000' }, '48960'],
    ['buy $1000 btc above 52000 stop 2%', 'long', '52000', { in: 'quote', amount: '1000' }, '50960'],
    ['buy btc above 52000 $1000 stop 2%', 'long', '52000', { in: 'quote', amount: '1000' }, '50960'],
    ['short btc below 48000 $1000 stop 2%', 'short', '48000', { in: 'quote', amount: '1000' }, '48960'],
    ['buy stop $500 at 2100 stop 2%', 'long', '2100', { in: 'quote', amount: '500' }, '2058'],
  ])('“%s”', (text, side, when, size, stop) => {
    const [row] = typed(text);
    expect(row).toMatchObject({ id: 'stop-entry', off: null });
    expect(row!.note).toContain('The exchange holds the order, also with the app closed');
    expect(asked(row)).toMatchObject({ do: 'open', side, when, size, stop, kind: 'market' });
  });

  it('takes a limit that stands beside the price it waits for', () => {
    const [row] = typed('buy stop btc 52000 limit 52100 $1000 stop 2%');
    expect(asked(row)).toMatchObject({ kind: 'limit', price: '52100', when: '52000', stop: '50960' });
  });

  // Catches: (-$26.25) in this line beside -$26.26 in its own side card (#21962).
  it('says what its stop loses in the cents of its review', () => {
    expect(typed('buy stop btc 52000 $1000 stop 2%')[0]!.note).toMatch(/stop 50,960 \([-−]26\.26 USDC\)/);
  });

  // Catches: one line that hides which of the two asks first.
  it('offers both where the words can mean either, and says which goes by itself', () => {
    const waits = typed('if btc crosses 52000, buy $1000 stop 2%');
    expect(ids(waits)).toEqual(['wait', 'stop-entry']);
    expect(waits.find((x) => x.id === 'wait')!.note).toContain('Orders require your confirmation.');
    expect(waits.find((x) => x.id === 'stop-entry')!.note).toContain('The exchange holds the order, also with the app closed');
    expect(asked(waits.find((x) => x.id === 'stop-entry'))).toMatchObject({ when: '52000', stop: '50960' });
    expect(ids(typed('buy btc above 52000 $1000 stop 2%'))).toEqual(['stop-entry', 'wait']);
    expect(ids(typed('buy stop btc 52000 $1000 stop 2%'))).toEqual(['stop-entry']);
  });

  it('keeps what can only ask first as it was', () => {
    expect(ids(typed('if btc closes the hour above 52000, buy $1000 stop 2%'))).toEqual(['wait']);
    expect(ids(typed('if btc falls to 48000, buy $1000 stop 2%'))).toEqual(['wait']);
    expect(ids(typed('if btc rises to 52000, buy $1000 of eth stop 2%'))).toEqual(['wait']);
    expect(ids(typed('if btc crosses 52000, buy $1000 stop 2%', plugOf({ offers: false })))).toEqual(['wait']);
  });

  it('asks what is missing and never fills it in', () => {
    expect(typed('buy btc above 52000')[0]).toMatchObject({
      id: 'stop-entry',
      off: 'How much?',
      next: ['buy btc above 52000 $100 stop 2%', 'buy btc above 52000 $500 stop 2%', 'buy btc above 52000 $1000 stop 2%'],
    });
    expect(typed('buy stop btc $1000 stop 2%')[0]).toMatchObject({ off: 'At which price?' });
    expect(typed('buy stop btc 49000 $1000 stop 2%')[0]!.off).toBe(
      'BTC is at 50,000, already above 49,000. To buy lower, use a limit order.',
    );
    expect(typed('buy stop btc 52000 $1000', plugOf({ offers: false }))[0]!.off).toContain('Use a limit order');
  });

  // Catches: a dead end for whoever never allowed stops: the review is where they can.
  it('says what has to be allowed first and still leads to its review', () => {
    const plug = plugOf(),
      words = 'Allow INTAFACED to set your stop the moment it does.',
      next = { words: 'Allow stops', start: async () => undefined };
    plug.preview = (draft) => partial<Preview>({ problems: [{ field: 'stop', words, weight: 'stops', next }], ...sized(draft) });
    const [row] = typed('buy stop btc 52000 $1000 stop 2%', plug);
    expect(row).toMatchObject({ id: 'stop-entry', off: null, note: expect.stringContaining(words) });
    expect(asked(row)).toMatchObject({ when: '52000' });
  });

  // Catches: the stop of an open trade read as a new short.
  it.each([
    ['sell stop btc 48000', 'long'],
    ['buy stop btc 52000', 'short'],
  ] as const)('“%s” beside an open %s is about that trade', (text, held) => expect(ids(typed(text, plugOf({ held })))).toEqual([]));
  it.each(['long stop 51000', 'buy btc below 48000', 'short btc above 52000', 'buy btc 1000 stop loss 2%', 'buy stop loss btc 2%'])(
    '“%s” is no stop entry',
    (text) => expect(ids(typed(text))).toEqual([]),
  );
});
