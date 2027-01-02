/** A stop that follows the price and an alert on an indicator, each in one line of Search. TEST figures. */
import { watchSchema } from '@intafaced/contracts/alert-watch';
import { expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { AlertAsk } from '../../plug/markets.ts';
import { goesSays } from '../alerts.ts';
import { Command } from './command.ts';
import { newWithTrail } from './newer-lines.ts';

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
    priceStep: () => '0.1',
  });
const held = (id: string, side: 'long' | 'short'): Position =>
  partial<Position>({
    market: id,
    side,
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
const make = vi.fn((...asked: unknown[]) => Promise.resolve({ id: `a${asked.length}`, market: 'BTC-PERP', price: '1' }));
const plugOf = (positions: readonly Position[], trails = true): Plug =>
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
    trades: live([]),
    trails: live(trails),
    who: live({ as: 'person', name: null, blocked: null }),
    quote: () => live(partial<Quote>({ mark: '50000' })),
    preview: () => partial<Preview>({ problems: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    daily: partial<NonNullable<Plug['daily']>>({
      find: () => [],
      alerts: { ...live([]), make, ways: live([]), look: () => ({ way: 'up', away: '0', problem: null }) } as never,
      lists: live([]) as never,
      inbox: live([]) as never,
    }),
  });
function first(text: string, plug: Plug) {
  const box = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined });
  box.open();
  box.type(text);
  return { box, row: box.read().rows[0]! };
}
const ONE = plugOf([held('ETH-PERP', 'long')]),
  TWO = plugOf([held('ETH-PERP', 'long'), held('SOL-PERP', 'short')]);

// Catches: a stop that follows from the wrong side or by another distance than was typed, or on a trade that was guessed.
it.each([
  ['trailing stop 2%', ONE, 'ETH-PERP', '98', { by: 'percent', away: '2' }],
  ['trail my eth stop by 2.5%', TWO, 'ETH-PERP', '97.5', { by: 'percent', away: '2.5' }],
  ['trailing stop of 2% below price on eth', TWO, 'ETH-PERP', '98', { by: 'percent', away: '2' }],
  ['put a trailing stop of $3 on sol', TWO, 'SOL-PERP', '103', { by: 'price', away: '3' }],
])('“%s” reviews it', (text, plug, id, stop, trail) => {
  const { row } = first(text, plug);
  expect(row.off).toBeNull();
  expect(row.acts?.[0]?.do).toEqual({ to: 'review', draft: { do: 'protect', market: id, stop, target: 'keep', trail } });
});
// Catches: "begins at 98" about a stop that follows at that distance already and stands at 99 (#22040).
it('says where the stop stands that follows at that distance already', () => {
  const trade = { ...held('ETH-PERP', 'long'), stop: { trigger: '99', trail: { by: 'percent', away: '2' } } as Position['stop'] },
    plug = {
      ...plugOf([trade]),
      preview: () => partial<Preview>({ problems: [{ field: 'stop', words: 'That is where it already is.', weight: 'stops' }] }),
    },
    { row } = first('trail eth 2%', plug);
  expect(row.off).toBe('That is where it already is.');
  expect(row.note).toMatch(/stands at 99(?:\.0+)?$/);
  expect(row.note).not.toContain('begins');
});
it.each([
  ['trailing stop', ONE, 'How far behind the price?', ['trail eth 1%', 'trail eth 2%', 'trail eth 5%']],
  ['trail eth 2', ONE, 'Percent or dollars?', ['trail eth 2%', 'trail eth $2']],
  ['trailing stop 2%', TWO, 'Which trade?', ['trail eth 2%', 'trail sol 2%']],
  ['trail btc 2%', ONE, 'You have no BTC trade.', []],
  ['trailing stop on half of eth 2%', ONE, 'A stop here covers all of a trade, not a part of it.', []],
  ['trailing stop on 50% of eth', ONE, 'A stop here covers all of a trade, not a part of it.', []],
  ['trail eth 100%', ONE, 'That is too far. The stop would stand below zero.', []],
  ['trailing stop 2%', plugOf([held('ETH-PERP', 'long')], false), 'The exchange here can’t hold a stop that follows the price.', []],
])('“%s” asks what is missing', (text, plug, off, next) => expect(first(text, plug).row).toMatchObject({ id: 'trail', off, next }));

// Catches: a new trade that gets a plain stop, or none, where the stop was meant to follow the price.
it.each([
  ['long btc 1000 trailing stop 2%', 'long btc 1000 stop 2%', '2'],
  ['buy $500 of eth with a 3% trailing stop', 'buy $500 of eth stop 3%', '3'],
  ['short sol 200 usd 5x and trail it by 1.5 percent', 'short sol 200 usd 5x stop 1.5%', '1.5'],
  ['long btc 1000 trailing stop loss 2% target 120', 'long btc 1000 target 120 stop 2%', '2'],
  ['long btc 1000 trailing stop', 'long btc 1000', null],
  ['long btc 1000 trailing stop $50', 'long btc 1000', null],
  ['long btc 1000 trailing stop 100%', 'long btc 1000', null],
])('“%s” is a new trade whose stop follows', (text, line, away) => expect(newWithTrail(text)).toMatchObject({ line, away }));
it.each(['long trailing stop 2%', 'trail eth 2%', 'put a trailing stop on eth 2%', 'put 2% trailing stop on eth', 'long btc 1000 stop 2%'])(
  '“%s” is no new trade with one',
  (text) => expect(newWithTrail(text)).toBeNull(),
);
it('hands the reader’s trade on with the distance, and never with a plain stop in its place', () => {
  const draft = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'quote', amount: '1000' },
      kind: 'market',
      stop: '49000',
      target: 'none',
    } as const,
    text = 'long btc 1000 trailing stop 2%',
    said = (trails: boolean) =>
      first(text, { ...plugOf([], trails), say: () => ({ draft, parts: [], problems: [], next: [] }) })
        .box.read()
        .rows.find((r) => r.thing.is === 'line')!;
  const row = said(true);
  expect(row.off).toBeNull();
  expect(row.note).toMatch(/stop 49,000(?:\.0+)?, follows 2% behind/);
  expect(row.thing).toMatchObject({ line: text, said: { draft: { ...draft, trail: { by: 'percent', away: '2' } } } });
  const not = said(false);
  expect(not.off).toBe('The exchange here can’t hold a stop that follows the price.');
  expect(not.thing).toMatchObject({ said: { draft: null, next: ['long btc 1000 stop 2%'] } });
});

// Catches: an alert on another number, side or timeframe than was typed.
const study = (id: string, set: number | number[], line = 0) => ({ is: 'study', id, set: [set].flat(), line });
const level = (value: string) => ({ is: 'level', value });
it.each([
  [
    'alert me when btc rsi below 30',
    { what: study('rsi', 14), way: 'below', than: { is: 'level', value: '30' }, frame: '1h', on: 'close' },
  ],
  [
    'tell me when sol 4h rsi is above 70',
    { what: study('rsi', 14), way: 'above', than: { is: 'level', value: '70' }, frame: '4h', on: 'close' },
  ],
  ['alert eth crosses ema 200 daily', { what: { is: 'price' }, way: 'through', than: study('ema', 200), frame: '1d', on: 'close' }],
  [
    'alert when btc funding above 0.01%',
    { what: { is: 'fact', fact: 'funding' }, way: 'above', than: { is: 'level', value: '0.0001' }, frame: null, on: 'touch' },
  ],
  [
    'tell me when btc funding goes negative',
    { what: { is: 'fact', fact: 'funding' }, way: 'below', than: level('0'), frame: null, on: 'touch' },
  ],
  [
    'alert me when btc funding goes below 0%',
    { what: { is: 'fact', fact: 'funding' }, way: 'below', than: level('0'), frame: null, on: 'touch' },
  ],
  [
    'alert me if funding turns negative on btc',
    { what: { is: 'fact', fact: 'funding' }, way: 'below', than: level('0'), frame: null, on: 'touch' },
  ],
  [
    'tell me when eth funding goes positive',
    { what: { is: 'fact', fact: 'funding' }, way: 'above', than: level('0'), frame: null, on: 'touch' },
  ],
  [
    'tell me when btc macd goes above zero',
    { what: study('macd', [12, 26, 9], 1), way: 'above', than: level('0'), frame: '1h', on: 'close' },
  ],
  [
    'alert btc open interest over 2b',
    { what: { is: 'fact', fact: 'interest' }, way: 'above', than: { is: 'level', value: '2000000000' }, frame: null, on: 'touch' },
  ],
  [
    'alert me if eth falls 10% in a day',
    { what: { is: 'fact', fact: 'move' }, way: 'below', than: level('-0.1'), frame: null, on: 'touch' },
  ],
  ['tell me when sol is up 5% in 24h', { what: { is: 'fact', fact: 'move' }, way: 'above', than: level('0.05'), frame: null, on: 'touch' }],
  [
    'alert btc open interest over 5m',
    { what: { is: 'fact', fact: 'interest' }, way: 'above', than: level('5000000'), frame: null, on: 'touch' },
  ],
  [
    'alert when ema 21 crosses above ema 50 on btc 4h',
    { what: study('ema', 21), way: 'above', than: study('ema', 50), frame: '4h', on: 'close' },
  ],
  ['alert me when the 9/21 ema cross', { what: study('ema', 9), way: 'through', than: study('ema', 21), frame: '1h', on: 'close' }],
  [
    'tell me when btc is under the 200 day moving average',
    { what: { is: 'price' }, way: 'below', than: study('sma', 200), frame: '1d', on: 'close' },
  ],
  ['alert golden cross eth', { what: study('sma', 50), way: 'above', than: study('sma', 200), frame: '1d', on: 'close' }],
  [
    'alert me on macd',
    { what: study('macd', [12, 26, 9], 1), way: 'through', than: study('macd', [12, 26, 9], 2), frame: '1h', on: 'close' },
  ],
  ['alert btc stoch rsi below 20 15m', { what: study('srsi', [14, 14, 3, 3]), way: 'below', than: level('20'), frame: '15m', on: 'close' }],
])('“%s” sets that alert', async (text, watch) => {
  make.mockClear();
  const { box, row } = first(text, ONE);
  expect(row.off).toBeNull();
  box.run(row);
  await vi.waitFor(() => expect(make).toHaveBeenCalledOnce());
  expect(watchSchema.safeParse(watch).success).toBe(true);
  expect(make.mock.calls[0]![0]).toMatchObject({ market: `${/eth|sol/.exec(text)?.[0].toUpperCase() ?? 'BTC'}-PERP`, on: { watch } });
});
it.each([
  ['alert btc rsi', 'At which number?'],
  ['alert btc ema', 'Which length?'],
  ['alert btc funding above 0.01', 'Percent an hour?'],
  ['alert btc moves 5% in a day', 'Up or down?'],
  ['alert btc funding above 0.01% per 8h', 'Funding is counted by the hour here.'],
  ['alert btc rsi below 30 2h', 'Alerts follow candles of 1m, 5m, 15m, 1h, 4h and 1d.'],
  ['alert btc rsi below 30 and macd crosses', 'One condition at a time.'],
  ['alert btc above 60000 and rsi below 30', 'One condition at a time.'],
  ['alert me when btc is oversold', 'Oversold by which measure?'],
  ['alert me on bollinger bands', 'Choose this one in Alerts.'],
])('“%s” makes no alert at a price', (text, off) => expect(first(text, ONE).row).toMatchObject({ id: 'alert', off }));

// Catches: an alert typed for what is so already that reads as if it told that, and then waits without a word for the next time.
it.each([
  ['alert me when btc funding below 1%', 'funding next goes below 1% an hour', 'funding goes below 1% an hour'],
  ['alert btc rsi below 99 1m', 'RSI 14 next goes below 99', 'RSI 14 goes below 99'],
  ['alert btc open interest above $1000', 'open interest next goes above 1000', 'open interest goes above $1K'],
  ['alert btc ema 20 crosses ema 50', 'EMA 20 next crosses EMA 50', 'EMA 20 crosses EMA 50'],
  ['alert me on a btc golden cross', 'SMA 50 next goes above SMA 200', 'MA 50 goes above MA 200'],
])('“%s” says it rings the next time, in the line, once it is set and in the list', async (text, says, listed) => {
  make.mockClear();
  const { row } = first(text, ONE),
    act = row.acts![0]!.do as { run: () => Promise<unknown> };
  expect(row.title).toBe(`Tell me when BTC: ${says}`);
  expect(await act.run()).toMatchObject({ good: true, words: expect.stringContaining(`Alert set · BTC · ${says}`) });
  expect(goesSays((make.mock.calls[0]![0] as AlertAsk).on!)).toBe(listed);
});
