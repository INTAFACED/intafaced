// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Position, Quote } from '../../plug.ts';
import type { Mark } from '../columns/chart.tsx';
import type { Hands } from '../desk/parts.ts';
import { reachOf, type Ears } from '../desk/chart/stage.ts';
import type { Used } from '../desk/chart/studies.ts';
import { PhoneStage } from './study-stage.ts';

const partial = <T>(some: Partial<T>): T => some as T,
  live = <T>(value: T): Live<T> => {
    const known: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => known, watch: () => () => {} };
  };
type Said = { word: string; x: number; y: number };
let said: Said[][], cleared: number[], older: number;
const sheet = (i: number): HTMLCanvasElement => {
  const canvas = document.createElement('canvas'),
    ink: unknown = new Proxy(
      {},
      {
        get: (_, name) =>
          name === 'canvas'
            ? canvas
            : name === 'measureText'
              ? (text: string) => ({ width: text.length * 6 })
              : name === 'fillText'
                ? (word: string, x: number, y: number) => void said[i]!.push({ word, x, y })
                : name === 'clearRect'
                  ? () => void cleared[i]!++
                  : () => ({ addColorStop: () => {} }),
        set: () => true,
      },
    );
  vi.spyOn(canvas, 'getContext').mockReturnValue(ink as CanvasRenderingContext2D);
  return canvas;
};
let stage: Seen;
/** Where a candle stands, by the time under it. */
class Seen extends PhoneStage {
  where(place: number): number {
    return this.xOf(place);
  }
}
const xOf = (place: number): number => stage.where(place);
const make = (studies: readonly Used[] = [], positions: readonly Position[] = []): Seen => {
  const host = document.createElement('div');
  Object.defineProperties(host, { clientWidth: { value: 374 }, clientHeight: { value: 300 } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, 374, 300);
  const candles: Candle[] = Array.from({ length: 240 }, (_, i) => ({
    t: i * 900_000,
    o: 1000,
    h: 1010 + (i % 7),
    l: 990,
    c: 1000 + (i % 3),
    v: 10,
  }));
  return new Seen(
    host,
    [sheet(0), sheet(1), sheet(2)],
    partial<Plug>({
      candles: () => Object.assign(live<readonly Candle[]>(candles), { older: () => Promise.resolve((older++, false)) }) as never,
      quote: () => live(partial<Quote>({ mark: '1002', last: '1002' })),
      positions: live(positions),
      orders: live([]),
      fills: live([]),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '0.1', sizeStep: '1' }),
    { iv: '15m', style: 'candles', scale: 'linear', volume: true, mine: true, studies, vs: [] },
    partial<Ears>({ hands: partial<Hands>({ held: live(null) }), still: true }),
  );
};
const words = (i: number): string[] => said[i]!.map((x) => x.word);
beforeEach(() => {
  said = [[], [], []];
  cleared = [0, 0, 0];
  older = 0;
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      moveTo() {}
      lineTo() {}
      closePath() {}
    },
  );
});
afterEach(() => {
  stage.end();
  vi.unstubAllGlobals();
});

// Catches: a candle read while they look elsewhere, or the finger's candle that changes when the candles come along.
it('goes through the past under a finger, back to now, and says the candle that is read', () => {
  stage = make();
  stage.frame(16);
  expect(words(2)).toContain('1,002.0');
  const before = xOf(200),
    drawn = cleared[2]!;
  stage.pan(120, 0);
  stage.frame(32);
  expect(xOf(200) - before).toBeCloseTo(120, 0);
  expect(stage.away.read()).toBe(true);
  // While nobody reads a candle the words over them stay, and their sheet isn't drawn again for each step of the finger.
  expect(cleared[2]).toBe(drawn);
  said[2] = [];
  stage.readAt(100);
  stage.frame(48);
  const place = stage.reading.read();
  expect(place.chosen).toBe(true);
  expect(words(2)).toContain('H');
  stage.readAt(null);
  stage.home();
  for (let t = 64; t < 3000; t += 16) stage.frame(t);
  expect(xOf(200)).toBeCloseTo(before, 0);
  expect(stage.away.read()).toBe(false);
});
// Catches: their stop, target or order missing from the chart, under the desk's name, or a press on it that means another line.
it('shows what is theirs under the phone’s own words, and finds the line under a finger', () => {
  stage = make();
  const own: Mark[] = [
    { price: '1001', kind: 'entry', word: 'Entry' },
    { price: '900', kind: 'stop', word: 'Stop loss' },
  ];
  stage.hear(own, '1008');
  stage.frame(16);
  stage.frame(32);
  expect(words(1).some((w) => w.startsWith('Entry'))).toBe(true);
  expect(words(1)).toContain('Stop loss');
  expect(words(1)).not.toContain('Stop');
  const name = said[1]!.find((x) => x.word === 'Stop loss')!;
  expect(stage.tapped(name.x + 5, name.y)?.kind).toBe('stop');
  expect(stage.tapped(180, name.y - 70)).toBeNull();
  // What the finger points at stands at its own height, and can be taken there.
  expect(stage.line()?.y).toBeCloseTo(stage.yAt(1008), 3);
  expect(stage.priceTo(stage.yAt(1008))).toBeCloseTo(1008, 6);
});
// Catches: "Stop loss, follows by 2% trails 2%": the desk's words behind the phone's, which say it already.
it('says once that a stop follows the price, or how much it covers', () => {
  const exit = { orderId: 's', trigger: '995', result: null, open: null },
    trade = {
      market: 'X-PERP',
      side: 'long',
      size: '2',
      entry: '1001',
      profit: '1',
      liquidation: null,
      target: null,
      guardsRead: 'known',
    } as const;
  for (const [stop, word] of [
    [{ ...exit, trail: { by: 'percent', away: '2' } }, 'Stop loss, follows by 2%'],
    [{ ...exit, covers: '0.5' }, 'Stop loss, 50% of it'],
  ] as const) {
    said = [[], [], []];
    stage?.end();
    stage = make([], [partial<Position>({ ...trade, stop })]);
    stage.hear([{ price: '995', kind: 'stop', word }], null);
    stage.frame(16);
    stage.frame(32);
    expect(words(1).filter((w) => w.startsWith('Stop'))).toEqual([word]);
  }
});
// Catches: an average of 200 that began a moment ago, and a day's average price without the day: two screens said two numbers for one candle.
it('asks for as much of the past as its indicators need', async () => {
  const one = (id: string, n: number): Used => ({ key: id + n, id, p: [n] });
  expect(reachOf({ iv: '15m', studies: [one('ema', 21), one('rsi', 14)] })).toBe(0);
  expect(reachOf({ iv: '15m', studies: [one('ema', 200)] })).toBe(600);
  expect(reachOf({ iv: '5m', studies: [one('vwap', 1)] })).toBe(288);
  expect(reachOf({ iv: '1m', studies: [one('vwap', 30)] })).toBe(1440);
  expect(reachOf({ iv: '1m', studies: [{ ...one('ema', 200), hidden: true }] })).toBe(0);
  stage = make();
  stage.frame(16);
  expect(older).toBe(0);
  stage.end();
  stage = make([one('ema', 200)]);
  stage.frame(16);
  expect(older).toBe(1);
});
