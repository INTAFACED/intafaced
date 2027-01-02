// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Order, Plug, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { tagName } from './marks.ts';
import { Stage, type Ears } from './stage.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
type Said = { word: string; y: number };
const sheet = (said: Said[]): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  const ink: unknown = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'canvas'
          ? canvas
          : name === 'measureText'
            ? (text: string) => ({ width: text.length * 6 })
            : name === 'fillText'
              ? (word: string, _x: number, y: number) => void said.push({ word, y })
              : () => ({ addColorStop: () => {} }),
      set: () => true,
    },
  );
  vi.spyOn(canvas, 'getContext').mockReturnValue(ink as CanvasRenderingContext2D);
  return canvas;
};
afterEach(() => vi.unstubAllGlobals());

const order = (i: number, side: 'buy' | 'sell', price: number): Order =>
  partial<Order>({
    id: `o${i}`,
    market: 'X-PERP',
    side,
    kind: 'limit',
    price: String(price),
    trigger: null,
    size: '1',
    filled: '0',
    closesOnly: false,
  });

// Catches: a whole order type reduced to “Take” or “Trigge” and a waiting exit drawn like an active one.
it('uses whole chart labels and keeps the order state and direction', () => {
  const narrow = (label: string) => label.length <= 5;
  expect(tagName('Take profit', '', '50%', narrow)).toBe('TP');
  expect(tagName('Take profit 2', '', undefined, narrow)).toBe('TP 2');
  expect(tagName('Take profit?', '↑ ', undefined, narrow)).toBe('↑ TP?');
  expect(tagName('Take profit waits', '↓ ', undefined, narrow)).toBe('↓ TP waits');
  expect(tagName('New take profit', '', undefined, narrow)).toBe('New TP');
  expect(tagName('Trigger', '', undefined, narrow)).toBe('Trigger');
  expect(tagName('Take profit', '', '50%', () => true)).toBe('Take profit 50%');
});

// Catches: with hundreds of waiting orders every label was squeezed into the axis, one over the other, and the price of now stood far from its line.
it.each([
  [750, ['↑ 300 more', '↓ 300 more']],
  // A narrow chart has no room for the word. The number stays: an arrow alone reads as one order.
  [500, ['↑ 300', '↓ 300']],
])('keeps the price of now at its own height, whatever waits, %i wide', (wide, outside) => {
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      moveTo() {}
      lineTo() {}
      closePath() {}
    },
  );
  const host = document.createElement('div'),
    said: Said[] = [];
  Object.defineProperties(host, { clientWidth: { value: wide }, clientHeight: { value: 500 } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, wide, 500);
  const candles: Candle[] = Array.from({ length: 60 }, (_, i) => ({ t: i * 3_600_000, o: 1000, h: 1050, l: 950, c: 1000, v: 10 })),
    // Two hundred in the picture right under the price, and three hundred on each side outside it.
    orders = [
      ...Array.from({ length: 200 }, (_, i) => order(i, 'buy', 996 - i * 0.1)),
      ...Array.from({ length: 300 }, (_, i) => order(1000 + i, 'buy', 700 - i)),
      ...Array.from({ length: 300 }, (_, i) => order(2000 + i, 'sell', 1400 + i)),
    ];
  const stage = new Stage(
    host,
    [sheet([]), sheet(said), sheet([])],
    partial<Plug>({
      candles: () => Object.assign(live<readonly Candle[]>(candles), { older: () => Promise.resolve(false) }) as never,
      quote: () => live(partial<Quote>({ mark: '1000', last: '1000' })),
      book: () => live({ bids: [], asks: [] }) as never,
      positions: live([]),
      orders: live<readonly Order[]>(orders),
      fills: live([]),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '0.1', sizeStep: '1' }),
    { iv: '1h', style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] },
    partial<Ears>({ hands: partial<Hands>({ held: live(null) }), still: true }),
  );
  try {
    stage.frame(16);
    const at = (word: string): number => said.find((x) => x.word === word)?.y ?? Number.NaN;
    expect(Math.abs(at('1,000.0') - stage.yAt(1000))).toBeLessThan(2);
    expect(said.filter((x) => /^[↑↓]/.test(x.word)).map((x) => x.word)).toEqual(outside);
    const prices = said.filter((x) => /^\d[\d,]*\.\d$/.test(x.word)).sort((a, b) => a.y - b.y);
    for (const [i, x] of prices.entries()) if (i) expect(x.y - prices[i - 1]!.y).toBeGreaterThan(18);
    // Each order that says its price says it at the height of its line.
    for (const x of prices.filter((x) => Number(x.word.replace(',', '')) < 997 && Number(x.word.replace(',', '')) > 975))
      expect(Math.abs(x.y - stage.yAt(Number(x.word.replace(',', ''))))).toBeLessThan(2);
  } finally {
    stage.end();
  }
});
