// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Draft, Known, Live, Market, Plug, Position, Preview, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { Stage, type Ears, type Setup } from './stage.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const sheet = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  const ink: unknown = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'canvas'
          ? canvas
          : name === 'measureText'
            ? (text: string) => ({ width: text.length * 7 })
            : () => ({ addColorStop: () => {} }),
      set: () => true,
    },
  );
  vi.spyOn(canvas, 'getContext').mockReturnValue(ink as CanvasRenderingContext2D);
  return canvas;
};
const W = 536;
class Seen extends Stage {
  tag(kind: string): number {
    return this.labels.find((l) => l.kind === kind)!.at;
  }
  /** Where the label of that price stands, and how far it is from every other one. */
  label(value: string): { at: number; room: number } {
    const one = this.labels.find((l) => l.value === value)!;
    return { at: one.at, room: Math.min(...this.labels.filter((l) => l !== one).map((l) => Math.abs(l.at - one.at))) };
  }
  /** The exchange says what stands there now. */
  placed(): void {
    this.remark();
  }
  get held(): string {
    return this.drag!.to;
  }
  get picture(): { lo: number; hi: number } {
    return { ...this.range! };
  }
  get pixelsACandle(): number {
    return this.bar;
  }
  get perPixel(): number {
    return (this.range!.hi - this.range!.lo) / (this.bottom - this.top);
  }
}
type Side = 'long' | 'short';
type Exit = 'stop' | 'target';
/** How far down the page the chart stands. */
let stands = 0;
let guard: NonNullable<Position['stop']>, asked: Draft[], stage: Seen, t: number, touch: (type: string, x: number, y: number) => void;
/** A chart of 48,000 to 50,000 with a position whose stop or target stands just outside. */
const open = (height: number, side: Side, exit: Exit, price: string, setup: Partial<Setup> = {}): void => {
  const host = document.body.appendChild(document.createElement('div')),
    sheets = [sheet(), sheet(), sheet()] as const,
    candles: Candle[] = Array.from({ length: 300 }, (_, i) => {
      const c = 49_000 + 900 * Math.sin(i / 9);
      return { t: i * 3_600_000, o: c - 40, h: c + 100, l: c - 100, c, v: 10 };
    });
  Object.defineProperties(host, { clientWidth: { value: W }, clientHeight: { value: height } });
  stands = 0;
  host.getBoundingClientRect = () => new DOMRect(0, stands, W, height);
  host.append(...sheets);
  const at = (guard = partial<NonNullable<Position['stop']>>({ orderId: exit, trigger: price }));
  stage = new Seen(
    host,
    [...sheets],
    partial<Plug>({
      candles: () => Object.assign(live<readonly Candle[]>(candles), { older: () => Promise.resolve(false) }) as never,
      quote: () => live(partial<Quote>({ mark: '49000', last: '49000' })),
      positions: live([
        partial<Position>({
          market: 'X-PERP',
          side,
          size: '1',
          entry: '49000',
          profit: '0',
          liquidation: null,
          target: null,
          stop: null,
          guardsRead: 'known',
          [exit]: at,
        }),
      ]),
      orders: live([]),
      fills: live([]),
      preview: () => partial<Preview>({ problems: [] }),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '1', sizeStep: '0.1' }),
    { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [], ...setup },
    partial<Ears>({ hands: partial<Hands>({ held: live(null), review: (draft) => void asked.push(draft) }), still: true, say: () => {} }),
  );
  touch = (type, x, y) =>
    void sheets[2].dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX: x, clientY: y, bubbles: true }));
  frames(40);
};
const frames = (n: number): void => {
  for (let i = 0; i < n; i++) stage.frame((t += 16));
};
const X = W - 30;
/** Takes the mark, pulls it `by` pixels, and trembles there sideways and by a hair up and down. */
const pull = (exit: Exit, by: number, trembles = 0): { price: number; picture: { lo: number; hi: number }; y: number } => {
  const y = stage.tag(exit);
  touch('pointermove', X, y);
  touch('pointerdown', X, y);
  for (let i = 1; i <= 5; i++) {
    touch('pointermove', X, y + (by * i) / 5);
    frames(1);
  }
  for (let i = 0; i < trembles; i++) {
    touch('pointermove', X + (i % 2), y + by + (i % 2) * 0.2);
    if (i % 3 === 0) frames(1);
  }
  touch('pointermove', X, y + by);
  frames(40);
  return { price: Number(stage.held), picture: stage.picture, y };
};
beforeEach(() => {
  asked = [];
  t = 0;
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
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const LOW = 198;
const ways = [
  ['long', 'stop', '47600', 1],
  ['long', 'target', '50400', -1],
  ['short', 'stop', '50400', -1],
  ['short', 'target', '47600', 1],
] as const;
const scales: readonly [string, Partial<Setup>][] = [
  ['linear', {}],
  ['log', { scale: 'log' }],
  ['a comparison', { scale: 'percent', vs: ['Y-PERP'] }],
];
// Catches: a scale that opens with every event of the mouse, so that on a low chart a hand resting past the edge makes the price run away.
it.each(ways.flatMap(([side, exit, price, out]) => scales.map(([name, setup]) => ({ side, exit, price, out, name, setup }))))(
  'asks only for the price where the hand is, on a low chart: $side, $exit, $name',
  ({ side, exit, price, out, setup }) => {
    open(LOW, side, exit, price, setup);
    // Over the candles a hand has more room before it is past the edge.
    const by = out > 0 ? 12 : -24,
      once = pull(exit, by);
    touch('pointerup', X, once.y + by);
    expect(asked.at(-1)).toMatchObject({ do: 'protect', [exit]: String(once.price) });
    stage.answered(false);
    frames(40);
    const rests = pull(exit, by, 150);
    expect(rests.price).toBe(once.price);
    expect(rests.picture.lo).toBeCloseTo(once.picture.lo, 0);
    expect(rests.picture.hi).toBeCloseTo(once.picture.hi, 0);
    // A short pull asks for a near price, and the scale holds the price and opens no further.
    const moved = (Number(price) - once.price) * out;
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(2 * Math.abs(by) * stage.perPixel);
    expect(once.picture.lo).toBeLessThanOrEqual(once.price + 1);
    expect(once.picture.hi).toBeGreaterThanOrEqual(once.price - 1);
    expect(once.picture.hi - once.picture.lo).toBeLessThan(4600);
  },
);
// Catches: a mark that stops at the edge, so that a far price can't be pulled any more, or a pull to nothing.
it('reaches a far price in one long pull, and never goes down to nothing', () => {
  open(LOW, 'long', 'stop', '47600');
  const whole = stage.picture.hi - stage.picture.lo;
  expect(pull('stop', 90).price).toBeLessThan(47_600 - 1.5 * whole);
  touch('pointermove', X, 5000);
  expect(Number(stage.held)).toBe(47_600 / 5);
  // And back again: the scale closes as the hand comes home.
  touch('pointermove', X, stage.tag('stop'));
  stage.cancel();
  frames(40);
  expect(stage.picture.lo).toBeGreaterThan(47_000);
});
// Catches: a mark that moves by another amount than the hand where there is plenty of room, or a scale that moves under it.
it('keeps the scale still while the hand stays in the picture', () => {
  open(660, 'long', 'stop', '48400');
  const before = stage.picture,
    per = stage.perPixel,
    { price, picture } = pull('stop', -40, 30);
  expect(picture).toEqual(before);
  expect(price).toBeCloseTo(48_400 + 40 * per, -1);
});

// Catches: a line above the charts that goes away while a stop is held. The chart slid up under the hand, and a pull upwards offered a lower stop.
it.each([-51, 51])('keeps the price in the hand when the chart itself moves by %i pixels', (by) => {
  open(520, 'long', 'stop', '48200');
  const y = stage.tag('stop');
  touch('pointermove', X, y);
  touch('pointerdown', X, y);
  touch('pointermove', X, y - 10);
  frames(1);
  const held = Number(stage.held);
  expect(held).toBeGreaterThan(48_200);
  stands = by;
  touch('pointermove', X + 1, y - 10);
  frames(1);
  expect(Number(stage.held)).toBe(held);
});

// Catches: the label of a stop that jumps up to 20 pixels from where the hand let it go, to make room for the old stop's label or the entry's, and back after
// the yes. The price was right, and a trader wanted to leave over it.
it.each([6, -12, 14, -20, 30, -55])(
  'leaves the label where the hand let it go: %i pixels, through the question and after the yes',
  (by) => {
    open(520, 'long', 'stop', '48400');
    const { price, y } = pull('stop', by),
      to = String(price),
      there = (what: string) => {
        const { at, room } = stage.label(to);
        expect(Math.abs(at - (y + by)), what).toBeLessThan(1);
        expect(room, what).toBeGreaterThan(15);
      };
    there('in the hand');
    touch('pointerup', X, y + by);
    frames(40);
    expect(asked.at(-1)).toMatchObject({ do: 'protect', stop: to });
    there('asked');
    stage.answered(true);
    guard.trigger = to;
    stage.placed();
    frames(40);
    there('placed');
  },
);
// Catches: a stop that waits below the picture. Its label at the edge pushed the new one up, away from the hand.
it('leaves the label at the hand also where the old one waits at the edge', () => {
  open(520, 'long', 'stop', '45000');
  const { price, y } = pull('stop', -12);
  touch('pointerup', X, y - 12);
  frames(40);
  expect(asked).toHaveLength(1);
  const { at, room } = stage.label(String(price));
  expect(Math.abs(at - (y - 12))).toBeLessThan(2);
  expect(room).toBeGreaterThan(15);
});

// Catches: Safari on a Mac, where two fingers that pinch on a chart enlarged the whole page and left the candles as they were. Chrome sends a wheel with Ctrl
// for them, Safari only events of its own, whose `scale` counts from the start of each pinch.
it('takes two fingers on a Mac’s trackpad in Safari for the candles, and keeps the page its size', () => {
  open(520, 'long', 'stop', '48400');
  const pinch = (type: string, scale: number): boolean => {
    const e = Object.assign(new MouseEvent(type, { clientX: 200, clientY: 200, bubbles: true, cancelable: true }), { scale });
    document.querySelector('canvas')!.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const before = stage.pixelsACandle;
  expect(pinch('gesturestart', 1)).toBe(true);
  for (const scale of [1.2, 1.5, 2]) expect(pinch('gesturechange', scale)).toBe(true);
  expect(pinch('gestureend', 2)).toBe(true);
  frames(60);
  expect(stage.pixelsACandle / before).toBeCloseTo(2, 1);
  pinch('gesturestart', 1);
  pinch('gesturechange', 0.5);
  pinch('gestureend', 0.5);
  frames(60);
  expect(stage.pixelsACandle / before).toBeCloseTo(1, 1);
});
