// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import type { Live, Market, MarketId, Plug, Position } from '../../plug.ts';
import { partial } from '../desk/hundred-person.testkit.ts';
import { chartSaid } from './study-said.ts';
import { readChoice, setChoice } from './study-way.ts';

const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => {} }),
  market = (id: string, base: string, kind: 'perp' | 'spot', name?: string): Market =>
    partial<Market>({ id: id as MarketId, base, quote: 'USDC', kind, group: 'crypto', ...(name ? { name } : {}) }),
  ALL = [
    market('BTC-USDC', 'BTC', 'spot', 'Bitcoin'),
    market('BTC-PERP', 'BTC', 'perp', 'Bitcoin'),
    market('ETH-PERP', 'ETH', 'perp', 'Ethereum'),
    market('SOL-PERP', 'SOL', 'perp', 'Solana'),
  ];
let plug: Plug;
const with_ = (open: string[] = []): Plug =>
  partial<Plug>({ markets: live(ALL), positions: live(open.map((m) => partial<Position>({ market: m as MarketId }))) });
beforeEach(() => {
  plug = with_();
});
const say = (text: string, here: string | null = null) => chartSaid(plug, here as MarketId | null, text),
  lines = (): string[] => readChoice(plug).studies.map((u) => `${u.id} ${u.p.join()}`);

// Catches: "btc 15m" refused, opened on the coin that is not the future, or opened with other candles than were asked for.
it('opens a coin with the candles that were said', () => {
  for (const [typed, id, step] of [
    ['btc 15m', 'BTC-PERP', '15m'],
    ['show me eth on the 4 hour chart', 'ETH-PERP', '4h'],
    ['Solana 1D', 'SOL-PERP', '1d'],
    ['5m btc', 'BTC-PERP', '5m'],
    ['1h chart', 'BTC-PERP', '1h'],
  ] as const) {
    const it = say(typed);
    expect(it?.market, typed).toBe(id);
    it!.keep();
    expect(readChoice(plug).step, typed).toBe(step);
  }
});
// Catches: a line without a coin that leaves the coin somebody is looking at, or their trade.
it('means the coin in front, then their trade, then bitcoin', () => {
  expect(say('15m', 'SOL-PERP')?.market).toBe('SOL-PERP');
  plug = with_(['ETH-PERP']);
  expect(say('add ema 200')?.market).toBe('ETH-PERP');
  expect(say('add ema 200 to sol')?.market).toBe('SOL-PERP');
  plug = with_();
  expect(say('rsi')?.market).toBe('BTC-PERP');
});
// Catches: an indicator that is there twice, that comes without candles to draw it on, or that takes the others with it when it goes.
it('adds and takes off the indicators it names', () => {
  say('add ema 200')!.keep();
  expect(readChoice(plug).step).toBe('15m');
  say('ema 20 50 200')!.keep();
  expect(lines()).toEqual(['ema 200', 'ema 20', 'ema 50']);
  expect(new Set(readChoice(plug).studies.map((u) => u.key)).size).toBe(3);
  say('add the 50 day moving average')!.keep();
  say('rsi')!.keep();
  say('add vwap')!.keep();
  expect(lines()).toEqual(['ema 200', 'ema 20', 'ema 50', 'sma 50', 'rsi 14', 'vwap 1']);
  expect(readChoice(plug).strips).toBe(1);
  say('remove ema 20')!.keep();
  say('take off rsi')!.keep();
  expect(lines()).toEqual(['ema 200', 'ema 50', 'sma 50', 'vwap 1']);
  expect(readChoice(plug).strips).toBe(0);
  expect(say('remove rsi')?.off).toBe('RSI isn’t on your chart.');
  say('hide volume')!.keep();
  expect(readChoice(plug).volume).toBe(false);
  say('session volume profile')!.keep();
  expect(readChoice(plug).sessions).toBe(true);
  say('hide the session volume')!.keep();
  expect(readChoice(plug).sessions).toBe(false);
});
// Catches: a promise the phone can't keep, and a trade or an order that is taken for a chart.
it('leaves alone what the phone’s chart doesn’t have, and what isn’t about a chart', () => {
  setChoice(plug, { step: '1h' });
  for (const typed of [
    'btc 3m',
    'add ichimoku',
    'order book',
    'save layout',
    'draw a trendline',
    'buy btc 15m',
    'ema 20 crosses 50',
    'rsi below 30',
    'alert me when rsi is above 70',
    'doge 15m',
    'add 200',
    'volume',
    'ema 0',
    'btc',
    '',
  ])
    expect(say(typed), typed).toBeNull();
});
