// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Draft, Known, Live, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Mark } from '../columns/chart.tsx';
import type { Hands } from '../desk/parts.ts';
import { reachOf, type Ears } from '../desk/chart/stage.ts';
import type { Drawings } from '../desk/chart/drawings.ts';
import type { Used } from '../desk/chart/studies.ts';
import { plotInk } from '../desk/look/chart.ts';
import { PhoneStage, phoneInks } from './study-stage.ts';

const partial = <T>(some: Partial<T>): T => some as T,
  live = <T>(value: T): Live<T> => {
    const known: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => known, watch: () => () => {} };
  };
type Said = { word: string; x: number; y: number };
let said: Said[][], cleared: number[], older: number, asked: Draft[], drawn: Drawings | null;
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
const make = (
  studies: readonly Used[] = [],
  positions: readonly Position[] = [],
  quote = live(partial<Quote>({ mark: '1002', last: '1002' })),
): Seen => {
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
      quote: () => quote,
      positions: live(positions),
      orders: live([]),
      fills: live([]),
      preview: () => partial<Preview>({ problems: [] }),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '0.1', sizeStep: '1' }),
    { iv: '15m', style: 'candles', scale: 'linear', volume: true, mine: true, studies, vs: [] },
    partial<Ears>({
      hands: partial<Hands>({ held: live(null), review: (draft) => void asked.push(draft) }),
      drawn: (next) => void (drawn = next),
      tool: () => {},
      still: true,
    }),
  );
};
const words = (i: number): string[] => said[i]!.map((x) => x.word);
beforeEach(() => {
  said = [[], [], []];
  cleared = [0, 0, 0];
  older = 0;
  asked = [];
  drawn = null;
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
  vi.useRealTimers();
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
// Catches: figures above the candles that stay behind, while the candle, a line or a profile under them has long gone on.
it('writes the figures above the candles again when the price goes on and nobody touches the chart', () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 239.5 * 900_000 });
  let last = '1002',
    heard = (): void => {};
  stage = make([], [], {
    read: () => ({ is: 'known', value: partial<Quote>({ mark: last, last }), at: 0 }),
    watch: (f) => {
      heard = f;
      return () => {};
    },
  });
  for (let t = 16; t < 400; t += 16) stage.frame(t);
  said[2] = [];
  last = '1005';
  heard();
  for (let t = 400; t < 2000; t += 16) stage.frame(t);
  expect(words(2)).toContain('1,005.0');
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

const HELD = partial<Position>({
  market: 'X-PERP',
  side: 'long',
  size: '2',
  entry: '1001',
  mark: '1002',
  profit: '1',
  liquidation: null,
  target: null,
  guardsRead: 'known',
  stop: { orderId: 's', trigger: '995', result: null, open: null },
});
// Catches: a stop that moves because a finger slipped over the chart, or a pull that asks for another price than the one it was let go at.
it('asks once for the price a line was let go at, and for nothing when the finger only slides or something else begins', () => {
  stage = make([], [HELD]);
  stage.hear([{ price: '995', kind: 'stop', word: 'Stop loss' }], null);
  stage.frame(16);
  stage.frame(32);
  const y = stage.yAt(995),
    edge = stage.plot + 20;
  // On the line, and not on its price or its name: there the finger moves the candles.
  expect(stage.hand(180, y)).toBeNull();
  const slips = stage.hand(edge, y)!;
  slips.go(edge, y + 30, false);
  slips.drop();
  const taps = stage.hand(edge, y)!;
  expect(taps.end(edge, y, false)).toBe(true);
  expect(asked).toEqual([]);
  stage.frame(48);
  const pulls = stage.hand(edge, stage.yAt(995))!;
  pulls.go(edge, stage.yAt(997), false);
  expect(pulls.end(edge, stage.yAt(997), true)).toBe(false);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ do: 'protect', market: 'X-PERP' });
  expect(Number((asked[0] as Extract<Draft, { do: 'protect' }>).stop)).toBeCloseTo(997, 0);
});
// Catches: a finger that rests past the edge of the large chart and makes the price run away.
it('asks for the price where the finger is, however long it trembles there', () => {
  const stop = partial<NonNullable<Position['stop']>>({ orderId: 's', trigger: '995' });
  stage = make(
    [],
    [
      partial<Position>({
        market: 'X-PERP',
        side: 'long',
        size: '1',
        entry: '1000',
        profit: '0',
        liquidation: null,
        stop,
        target: null,
        guardsRead: 'known',
      }),
    ],
  );
  stage.frame(16);
  const edge = stage.plot + 20,
    past = (trembles: number): string => {
      const y = stage.yAt(995),
        finger = stage.hand(edge, y)!;
      for (let i = 0; i <= trembles; i++) {
        finger.go(edge + (i % 2), 290, false);
        stage.frame(32 + i * 16);
      }
      finger.end(edge, 290, true);
      stage.answered(false);
      for (let i = 0; i < 40; i++) stage.frame(5000 + i * 16);
      return (asked.at(-1) as Extract<Draft, { do: 'protect' }>).stop as string;
    };
  const once = past(0);
  expect(Number(once)).toBeLessThan(990);
  expect(past(120)).toBe(once);
});
// Catches: a shape that stands elsewhere than the finger said, and a half-drawn one that stays when two fingers zoom.
it('draws in one pull or point by point, and leaves nothing behind when something else begins', () => {
  stage = make();
  stage.frame(16);
  stage.take('line');
  const at = (price: number, place: number): [number, number] => [xOf(place), stage.yAt(price)];
  const gone = stage.hand(...at(1003, 180))!;
  gone.go(...at(1005, 200), false);
  gone.drop();
  expect(drawn).toBeNull();
  const pull = stage.hand(...at(1003, 180))!;
  pull.go(...at(1005, 200), false);
  pull.end(...at(1005, 200), true);
  expect(drawn).toHaveLength(1);
  expect(drawn![0]!.at.map((x) => x.t / 900_000)).toEqual([180, 200]);
  stage.take('line');
  for (const spot of [at(1003, 195), at(1006, 210)]) stage.hand(...spot)!.end(...spot, false);
  expect(drawn).toHaveLength(2);
  expect(drawn![1]!.at.map((x) => x.t / 900_000)).toEqual([195, 210]);
});
// Catches: a brush that waits for a second tap on the phone, or whose line is only its first and last point.
it('draws by hand under a finger, whether it rested first or not', () => {
  for (const rested of [false, true]) {
    drawn = null;
    stage = make();
    stage.frame(16);
    stage.take('brush');
    const hand = stage.hand(60, 120)!;
    if (rested) hand.rests!();
    for (let i = 1; i <= 40; i++) hand.go(60 + 4 * i, 120 + 40 * Math.sin(i / 6), rested);
    hand.end(220, 120 + 40 * Math.sin(40 / 6), true);
    expect(drawn).toHaveLength(1);
    expect(drawn![0]).toMatchObject({ shape: 'line', as: 'brush' });
    expect(drawn![0]!.run!.length).toBeGreaterThan(4 * 5);
    expect(stage.aim.read()).toBeNull();
    stage.take('brush');
    expect(stage.hand(60, 200)!.end(60, 200, false)).toBe(false);
    expect(drawn).toHaveLength(1);
    if (!rested) stage.end();
  }
});

it('the chart that stays keeps the phone’s colours when another one goes', () => {
  // Catches: the chart of a replay in the desk's green and orange, because the sheet it came from closed after it stood.
  const desk = plotInk.up,
    sheet = phoneInks(),
    room = phoneInks(),
    phone = plotInk.up;
  expect(phone).not.toBe(desk);
  sheet();
  expect(plotInk.up).toBe(phone);
  room();
  expect(plotInk.up).toBe(desk);
});
