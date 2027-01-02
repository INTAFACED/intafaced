/** An entry that waits for a breakout, said in one line of Search. The sentence is read by the reader of every other line. TEST figures. */
import { describe, expect, it, vi } from 'vitest';
import { readWait } from '../../live/waits/read.ts';
import { say } from '../../live/say/reader.ts';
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
const PRICES: Readonly<Record<string, string>> = { 'BTC-PERP': '50000', 'SOL-PERP': '58.88', 'ETH-PERP': '2000', 'ETH-USDC': '2000' };
const markets = Object.keys(PRICES).map((id) =>
  partial<Market>({
    id,
    base: id.split('-')[0]!,
    name: id.startsWith('BTC') ? 'Bitcoin' : id.startsWith('SOL') ? 'Solana' : 'Ethereum',
    quote: 'USDC',
    kind: id.endsWith('-PERP') ? 'perp' : 'spot',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: id.endsWith('-PERP') ? 40 : null,
    sizeStep: '0.00001',
    priceStep: () => (id.startsWith('BTC') ? '1' : id.startsWith('SOL') ? '0.01' : '0.1'),
    minValue: '10',
  }),
);
const sized = (draft: Draft): Partial<Preview> =>
  draft.do === 'open' && draft.size.in === 'quote' ? { size: '0.01', effect: 'adds', ownIfStop: '-26.251' } : { size: '0.01' };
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
  const mine = {
    pos,
    unread: false,
    old: false,
    coins: [],
    orders: [],
    watch: [],
    setting: () => ({ lev: ONE, mode: 'cross' }),
    lastRisk: null,
    money: { equity: parse('10000'), free: () => parse('10000') },
  } as never;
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
    say: (text, here, how) => say(mine, look, markets, text, here, how),
    waits: {
      ...live([]),
      look: (line: string, here: string | null) =>
        readWait(
          {
            mine,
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

  // Catches: a breakout in the middle of a sentence left out, and the rest opened as a purchase of now.
  it.each([
    'long sol $1500 stop entry 60.5 stop 58',
    'long sol $1500 stop 58 stop entry 60.5',
    'stop 58 long sol $1500 stop entry 60.5',
    'sol long $1500, stop entry 60.5, stop 58',
    'sol stop entry 60.5 $1500 stop 58',
    'long sol 1500 stop entry 60.5 stop 58',
    'long sol $1500 buy stop 60.5 stop 58',
    'long sol $1500 stop market 60.5 stop 58',
    'long sol $1500 trigger 60.5 stop 58',
    'buy sol $1500 if it breaks 60.5 stop 58',
    'buy $1500 sol stop 58 when it breaks above 60.5',
    'i want to long sol $1500 once it breaks 60.5 stop 58',
    'if it breaks 60.5 long sol $1500 stop 58',
    'if sol breaks 60.5, buy $1500 stop 58',
    'sol breaks 60.5 long $1500 stop 58',
    'long sol $1500 on a break of 60.5 stop 58',
    'go long sol on a breakout above 60.5, $1500, stop 58',
    'long the sol breakout at 60.5 with $1500 and a stop at 58',
    'long sol $1500 breakout stop 58 60.5',
    'sol 60.5 breakout long $1500 stop 58',
    'sol buy above 60.5 $1500 stop 58',
    'long sol $1500 stop 58 above 60.5',
    'buy sol $1500 if it crosses 60.5 stop 58',
    'compra sol $1500 si rompe 60.5 stop 58',
    'compra $1500 de sol cuando rompa 60,5 con stop en 58',
    'si sol rompe 60.5 compra $1500 stop 58',
    'largo sol $1500 ruptura 60.5 stop 58',
    'abre largo en sol con $1500 si supera 60.5 con stop en 58',
    'comprar sol $1500 entrada stop 60.5 stop 58',
    'orden stop de entrada sol 60.5 $1500 stop 58',
    'compra sol $1500 por encima de 60.5 stop 58',
  ])('“%s” waits for 60.5', (text) => {
    const [row] = typed(text);
    expect(row).toMatchObject({ id: 'stop-entry', off: null });
    expect(asked(row)).toEqual({
      do: 'open',
      market: 'SOL-PERP',
      side: 'long',
      size: { in: 'quote', amount: '1500' },
      kind: 'market',
      when: '60.5',
      stop: '58',
      target: 'none',
    });
  });
  it.each([
    'short sol $1500 stop entry 57 stop 59',
    'short sol $1500 stop 59 breakout 57',
    'sell sol $1500 if it breaks 57 stop 59',
    'short sol $1500 on a breakdown below 57 stop 59',
    'vende $1500 de sol si pierde 57 con stop en 59',
    'corto sol $1500 cuando rompa 57 stop 59',
  ])('“%s” waits for 57', (text) => {
    expect(asked(typed(text)[0])).toMatchObject({ market: 'SOL-PERP', side: 'short', size: { amount: '1500' }, when: '57', stop: '59' });
  });
  it('keeps the size, the leverage, the target and a share of the price as they were said', () => {
    expect(asked(typed('buy sol $1500 if it breaks 60.5 stop 2%')[0])).toMatchObject({ when: '60.5', stop: '59.29' });
    expect(asked(typed('long 10 sol 5x tp 65 stop entry 60.5 sl 58')[0])).toMatchObject({
      size: { in: 'base', amount: '10' },
      leverage: '5',
      target: '65',
      when: '60.5',
      stop: '58',
    });
    expect(asked(typed('compra sol si rompe 60.5 arriesgando $100 stop 58')[0])).toMatchObject({ size: { in: 'risk', amount: '100' } });
    expect(asked(typed('long sol $1500 stop entry 60.5 limit 60.7 stop 58')[0])).toMatchObject({
      kind: 'limit',
      price: '60.7',
      when: '60.5',
    });
  });

  // Catches: an order ready on Enter although nobody can say for sure which price it should come in at.
  it.each([
    ['long sol $1500 stop entry stop 58', 'At which price?'],
    ['long sol $1500 if it breaks stop 58', 'At which price?'],
    ['compra sol $1500 si rompe stop 58', 'At which price?'],
    ['long sol $1500 stop limit 60.5 stop 58', 'At which limit?'],
    ['buy stop limit sol 60.5 $1500 stop 58', 'At which limit?'],
    ['buy sol $1500 if it breaks 57 stop 55', 'SOL is at 58.88, already above 57.00. To buy lower, use a limit order.'],
    ['long sol $1500 at 60.5 stop 58', '60.5 is above the price. Wait for it, or go in now?'],
    ['long sol $1500 entry 60.5 stop 58', '60.5 is above the price. Wait for it, or go in now?'],
    ['long sol $1500 stop 58 break even at 60', 'I don’t know what “break even at 60” should do here. Leave it out.'],
  ])('“%s” asks', (text, words) => {
    const rows = typed(text);
    expect(rows[0]).toMatchObject({ off: words });
    expect(rows.map(asked).filter(Boolean)).toEqual([]);
  });
  it.each([
    'long sol $1500 breakout 60.5 at 60.7 stop 58',
    'short btc $1000 stop entry 48000 stop 49000',
    'long sol $1500 wobble breakout 60.5 stop 58',
  ])('“%s” is never ready', (text) => {
    const rows = typed(text, plugOf({ held: 'long' }));
    expect(rows[0]!.off).toBeTruthy();
    expect(rows.map(asked).filter(Boolean)).toEqual([]);
  });
  it('leaves another coin’s price, a lower one and an open trade to the order that asks first', () => {
    expect(ids(typed('if btc breaks 52000 buy eth $500 stop 2%'))).toEqual(['wait']);
    expect(ids(typed('if btc breaks below 48000, buy $1000 stop 2%'))).toEqual(['wait']);
    expect(ids(typed('close btc if it breaks 48000', plugOf({ held: 'long' })))).toEqual(['wait']);
  });

  it('takes a limit that stands beside the price it waits for', () => {
    const [row] = typed('buy stop btc 52000 limit 52100 $1000 stop 2%');
    expect(asked(row)).toMatchObject({ kind: 'limit', price: '52100', when: '52000', stop: '50960' });
  });

  // Catches: (-$26.25) in this line beside -$26.26 in its own side card (#21962).
  it('says what its stop loses in the cents of its review', () => {
    expect(typed('buy stop btc 52000 $1000 stop 2%')[0]!.note).toMatch(/stop 50,960 \([-−]26\.26 USDC\)/);
  });
  // Catches: "stop 50,960 (-$26.26)" in this line, counted from the worst entry, beside -$21.01 in the review of the same order.
  it('names the loss its review leads with, not the one from the worst entry', () => {
    const plug = plugOf();
    plug.preview = () =>
      partial<Preview>({
        problems: [],
        size: '0.01',
        effect: 'opens',
        ifStop: '-26.251',
        worstEntry: '52260',
        filled: { ifStop: '-21.001' } as never,
      });
    const note = typed('buy stop btc 52000 $1000 stop 2%', plug)[0]!.note;
    expect(note).toMatch(/stop 50,960 \([-−]21\.01 USDC\)/);
    expect(note).not.toContain('26.26');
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
