// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Dec, Draft, Known, Live, Market, Plug, Position, Preview, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { SHAPES, begun, grips, kindOf, moved, openKept, type Drawing, type Drawings, type P, type Paper, type Shape } from './drawings.ts';
import './counts.ts';
import { fitOf } from './fit.ts';
import { drawShape } from './shapes.ts';
import { stroked, strokeOn } from './stroke.ts';
import { Stage, type Ears } from './stage.ts';
import { placeOf } from './steps.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const HOUR = 3_600_000;

// ---------------------------------------------------------------- what is kept

const SWINGS: Candle[] = Array.from({ length: 600 }, (_, i) => {
  const c = 100 + i / 2 + (i % 2 ? 10 : -10);
  return { t: i * HOUR, o: c, h: c + 1, l: c - 1, c, v: 1 };
});
/** One pixel for each hour and each dollar. */
const paper: Paper = {
  x: (t) => t / HOUR,
  y: (p) => 400 - p,
  edge: (t) => t / HOUR,
  profile: () => null,
  // An average that stands still: what it is worked out to is asked in `anchors.test.ts`.
  vwap: (d) => ({
    start: d.at[0]!.t / HOUR,
    end: 600,
    mean: new Float64Array(601).fill(300),
    deviation: new Float64Array(601),
    before: null,
  }),
  // What it is worked out to is asked below.
  fit: (d) => fitOf(SWINGS, '1h', d.at[0]!.t, d.at[1]!.t, false, () => false),
  at: (place) => place,
  place: (x) => x,
  left: 0,
  right: 600,
  top: 0,
  bottom: 400,
};
/** Everything that is painted for one drawing, in order: each piece with the ink, the width, the dashes and the letters it is painted with. */
function strokes(d: Drawing, picked = false): string[] {
  const told: string[] = [],
    now: Record<string, unknown> = {};
  let path: string[] = [];
  const paints: Record<string, readonly string[]> = {
    stroke: ['strokeStyle', 'lineWidth', 'dash'],
    fill: ['fillStyle'],
    fillRect: ['fillStyle'],
    fillText: ['fillStyle', 'font', 'textAlign'],
  };
  const c = new Proxy(
    {},
    {
      get: (_, key) => {
        const name = String(key);
        if (name === 'measureText') return (text: string) => ({ width: text.length * 6 });
        return (...a: unknown[]) => {
          const said = `${name}(${a.map((v) => (typeof v === 'number' ? +v.toFixed(3) : v)).join()})`;
          if (name === 'setLineDash') now['dash'] = a.join();
          else if (name === 'beginPath') path = [];
          else if (!(name in paints)) path.push(said);
          else told.push([said, ...(name === 'stroke' || name === 'fill' ? path : []), ...paints[name]!.map((k) => now[k])].join(' '));
        };
      },
      set: (_, name, value) => ((now[String(name)] = value), true),
    },
  ) as CanvasRenderingContext2D;
  drawShape(c, d, paper, {
    head: 20,
    words: (p) => p.toFixed(1),
    exact: (p) => p.toFixed(1),
    iv: '1h',
    picked,
    knob: 4,
    places: (a, b) => Math.round((b - a) / HOUR),
    source: () => '5m candles',
  });
  return told;
}
const spot = (hour: number, p: number) => ({ t: hour * HOUR, p });
/** As the app of 1 January 2027 kept them: what people have today. */
const TODAY: Drawings = [
  { id: 'a', shape: 'line', at: [spot(50, 100), spot(200, 180)] },
  { id: 'b', shape: 'ray', at: [spot(50, 100), spot(200, 180)], ink: 'sky' },
  { id: 'c', shape: 'level', at: [spot(50, 120)], words: 'Weekly open', locked: true },
  { id: 'd', shape: 'channel', at: [spot(50, 100), spot(200, 180), spot(90, 200)] },
  { id: 'e', shape: 'box', at: [spot(50, 100), spot(200, 180)], ink: 'rose' },
  { id: 'f', shape: 'fib', at: [spot(150, 100), spot(300, 320)] },
  { id: 'g', shape: 'measure', at: [spot(50, 100), spot(200, 180)] },
  { id: 'h', shape: 'text', at: [spot(50, 100)], words: 'Here' },
  { id: 'i', shape: 'long', at: [spot(50, 200), spot(150, 180), spot(150, 240)] },
  { id: 'j', shape: 'short', at: [spot(50, 200), spot(150, 220), spot(150, 160)] },
  { id: 'k', shape: 'profile', at: [spot(50, 100), spot(200, 180)] },
];
// Catches: a drawing somebody has that looks, or is grabbed, otherwise after an update. The sum is that of the version before the newer tools.
const looksOf = (them: Drawings): string => {
  const all = them.flatMap((d) => [d.id, ...strokes(d), ...strokes(d, true)]),
    under = them.map((d) => {
      let held = '';
      for (let x = 10; x < 400; x += 7) for (let y = 10; y < 400; y += 7) held += String(grips(d, x, y, paper) ?? '-')[0];
      return held;
    });
  return createHash('sha256')
    .update(JSON.stringify([all, under]))
    .digest('hex')
    .slice(0, 16);
};
it('opens every drawing of before exactly as it was', () => {
  expect(openKept(TODAY).list).toBe(TODAY);
  expect(looksOf(TODAY)).toBe('1d338fef5aa28581');
});

/** What the app of 1 January 2027 can draw, and how many spots it reads of each without looking. It fails on any other. */
const BEFORE: Readonly<Record<string, number>> = {
  line: 2,
  ray: 2,
  level: 1,
  channel: 2,
  box: 2,
  fib: 2,
  measure: 2,
  text: 1,
  long: 3,
  short: 3,
  profile: 2,
};
const WAVE = Array.from({ length: 50 }, (_, i) => spot(100 + 2 * i, 150 + 50 * Math.sin(i / 8)));
const NEWER = SHAPES.filter((s) => s.of).map((s) => s.shape);
const fresh = (shape: Shape): Drawing => ({
  ...begun(
    'n',
    shape,
    [spot(100, 100), spot(200, 200), spot(260, 150), spot(300, 260), spot(340, 210), spot(400, 320)].slice(
      0,
      SHAPES.find((s) => s.shape === shape)!.spots,
    ),
  ),
  ...(shape === 'brush'
    ? stroked(
        WAVE,
        WAVE.map((a): P => [paper.x(a.t), paper.y(a.p)]),
      )!
    : {}),
});
// Catches: a page that was open since yesterday, or the phone with yesterday's app, that fails on a drawing of a newer tool and shows no chart.
it.each(NEWER)('keeps %s as something that yesterday’s app can draw', (shape) => {
  const kept = JSON.parse(JSON.stringify(fresh(shape))) as Drawing;
  expect(BEFORE[kept.shape]).toBeDefined();
  expect(kept.at.length).toBeGreaterThanOrEqual(BEFORE[kept.shape]!);
  for (const { t, p } of kept.at) expect(Number.isFinite(t) && Number.isFinite(p) && p > 0).toBe(true);
  // That app moved one end of it and kept the rest: it is still the same tool here.
  const there = { ...kept, at: kept.at.map((a, i) => (i ? a : { ...a, p: a.p + 10 })) };
  expect(kindOf(there)).toBe(shape);
  expect(strokes(there).length).toBeGreaterThan(0);
});
/** The newer ones there were when each tool got a file of its own. */
const OWN_FILE: readonly Shape[] = ['extended', 'hray', 'vertical', 'pitchfork', 'brush', 'extension', 'prices', 'dates', 'vwap'];
/** Each newer one while its second end is pulled, finished, and after each of its ends and all of it moved. */
const NOW: Drawings = NEWER.filter((shape) => OWN_FILE.includes(shape)).flatMap((shape) => {
  const d = fresh(shape),
    to = (grip: number | 'body') => moved(d, grip, spot(0, 0), grip === 'body' ? spot(30, 25) : spot(150, 90), Math.round);
  return [
    d,
    ...(d.at.length > 2 ? [{ ...d, at: d.at.slice(0, 2) }] : []),
    to('body'),
    to(0),
    to(1),
    { ...d, words: 'Here', dash: 'dot', wide: 3 },
  ];
});
// Catches: a tool whose look, hold or way of moving changes with the files it lies in. The sum is that of the version before each had its own.
it('draws, holds and moves every newer one as it did', () => {
  expect(NOW.length).toBeGreaterThan(40);
  expect(looksOf(NOW)).toBe('2ebd04170752954f');
});
it('moves every one of before as it did', () => {
  const all = TODAY.flatMap((d) => (['body', 0, 1, 2] as const).map((grip) => moved(d, grip, spot(0, 0), spot(150, 190), Math.round).at));
  expect(createHash('sha256').update(JSON.stringify(all)).digest('hex').slice(0, 16)).toBe('17dd15f24fe58e37');
});
it('draws one of a tool it doesn’t know as what it was kept as', () => {
  const line = TODAY[0]!;
  expect(strokes({ ...line, as: 'of tomorrow' })).toEqual(strokes(line));
});
it.each(NEWER)('takes %s by its line, and moves it as a whole', (shape) => {
  const d = fresh(shape),
    held: [number, number][] = [];
  for (let x = 1; x < 600; x += 3) for (let y = 1; y < 400; y += 3) if (grips(d, x, y, paper) !== null) held.push([x, y]);
  expect(held.length).toBeGreaterThan(5);
  // Never the whole chart: the candles behind it can still be pulled.
  expect(held.length).toBeLessThan((200 * 133) / 4);
  const on = moved(d, 'body', spot(0, 0), spot(10, 20), (p) => p);
  expect(on.at[0]!.t).toBe(d.at[0]!.t + 10 * HOUR);
  expect(on).toMatchObject({ id: d.id, shape: d.shape, as: shape });
  expect(on.at).toHaveLength(d.at.length);
});

// ---------------------------------------------------------------- under a hand

const [W, H] = [640, 400];
class Seen extends Stage {
  heightOf(kind: string): number {
    return this.labels.find((l) => l.kind === kind)!.y;
  }
}
const sheet = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  const c: unknown = new Proxy(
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
  vi.spyOn(canvas, 'getContext').mockReturnValue(c as CanvasRenderingContext2D);
  return canvas;
};
const CANDLES: Candle[] = Array.from({ length: 300 }, (_, i) => {
  const c = 49_000 + 900 * Math.sin(i / 9);
  return { t: i * HOUR, o: c - 40, h: c + 100, l: c - 100, c, v: 10 };
});
/** The trade that stands, and how the chart hears that its stop was placed somewhere else. */
let trade: Known<Position[]>, heard: () => void;
const stopAt = (trigger: Dec): void => {
  trade = {
    is: 'known',
    at: 0,
    value: [
      partial<Position>({
        market: 'X-PERP',
        side: 'long',
        size: '1',
        entry: '49200',
        profit: '0',
        liquidation: null,
        target: null,
        stop: partial<NonNullable<Position['stop']>>({ orderId: 'stop', trigger }),
        guardsRead: 'known',
      }),
    ],
  };
};
let stage: Seen, asked: Draft[], drawn: Drawings, written: string[], t: number;
const frames = (n: number): void => {
  for (let i = 0; i < n; i++) stage.frame((t += 16));
};
let touch: (type: string, x: number, y: number, held?: PointerEventInit) => void;
const open = (drawings: Drawings = []): void => {
  const host = document.body.appendChild(document.createElement('div')),
    sheets = [sheet(), sheet(), sheet()] as const;
  Object.defineProperties(host, { clientWidth: { value: W }, clientHeight: { value: H } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
  host.append(...sheets);
  drawn = drawings;
  stage = new Seen(
    host,
    [...sheets],
    partial<Plug>({
      candles: () => Object.assign(live<readonly Candle[]>(CANDLES), { older: () => Promise.resolve(false) }) as never,
      quote: () => live(partial<Quote>({ mark: '49000', last: '49000' })),
      positions: { read: () => trade, watch: (f: () => void) => ((heard = f), () => {}) },
      orders: live([]),
      fills: live([]),
      book: () => live({ bids: [], asks: [], spread: '0', mid: '49000' }),
      preview: () => partial<Preview>({ problems: [] }),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '1', sizeStep: '0.1' }),
    { iv: '1h', style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] },
    partial<Ears>({
      hands: partial<Hands>({ held: live(null), review: (draft) => void asked.push(draft), press: () => {} }),
      still: true,
      say: () => {},
      tool: () => {},
      write: (d) => void written.push(d.id),
      drawn: (next) => {
        drawn = next;
        stage.draw(next);
      },
    }),
  );
  stage.draw(drawings);
  touch = (type, x, y, held = {}) =>
    void sheets[2].dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX: x, clientY: y, bubbles: true, ...held }));
  frames(40);
};
const pull = (from: readonly [number, number], to: readonly [number, number], held: PointerEventInit = {}): void => {
  touch('pointermove', ...from);
  touch('pointerdown', ...from, held);
  for (let i = 1; i <= 4; i++) {
    touch('pointermove', from[0] + ((to[0] - from[0]) * i) / 4, from[1] + ((to[1] - from[1]) * i) / 4, held);
    frames(1);
  }
  touch('pointerup', ...to, held);
  frames(2);
};
beforeEach(() => {
  asked = [];
  stopAt('48400');
  written = [];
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
  stage?.end();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

// Catches: words asked for while the button is still down. The browser then gives the keyboard to the chart, and the empty text goes away again.
it('asks for the words of a text when the press ends', () => {
  open([]);
  stage.take('text');
  touch('pointermove', 200, 120);
  touch('pointerdown', 200, 120);
  expect([drawn.length, written.length]).toEqual([1, 0]);
  touch('pointerup', 200, 120);
  expect(written).toEqual([drawn[0]!.id]);
});

// Catches: a line somebody drew on their stop that is moved instead of the stop, and the other way round, a drawing that asks for an order.
it('gives the press to the stop where a drawing lies on it, and asks for nothing when a drawing is moved', () => {
  const last = CANDLES.at(-1)!.t;
  open([
    { id: 'on', shape: 'level', at: [{ t: last, p: 48_400 }] },
    {
      id: 'ray',
      shape: 'ray',
      as: 'hray',
      at: [
        { t: 0, p: 48_400 },
        { t: HOUR, p: 48_400 },
      ],
    },
    {
      id: 'brush',
      shape: 'line',
      as: 'brush',
      at: [
        { t: 0, p: 48_400 },
        { t: last, p: 48_400 },
      ],
      run: 'AAAA__AA',
    },
    { id: 'off', shape: 'level', at: [{ t: last, p: 49_600 }] },
  ]);
  const y = stage.heightOf('stop');
  pull([200, y], [200, y + 30]);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ do: 'protect' });
  expect(stage.drawings.find((d) => d.id === 'on')!.at[0]!.p).toBe(48_400);
  expect(stage.drawings.find((d) => d.id === 'brush')!.at[0]!.p).toBe(48_400);
  expect(drawn).toBe(stage.drawings);
  stage.answered(false);
  frames(40);
  const high = stage.yAt(49_600);
  pull([200, high], [200, high + 30]);
  expect(drawn.find((d) => d.id === 'off')!.at[0]!.p).toBeLessThan(49_600);
  expect(asked).toHaveLength(1);
});

// Catches: a stop pulled past the edge of the picture whose label jumps away from where the hand let it go, before the yes or after it, and a no that
// leaves the prices as the hand had opened them.
it('keeps a stop where the hand let it go, and the prices around it', () => {
  open();
  const y = stage.heightOf('stop'),
    before = stage.shows(),
    low = stage.yAt(before[0]);
  const far = (): void => {
    pull([200, y], [200, low + 30]);
    frames(40);
  };
  far();
  expect(stage.shows()[0]).toBeLessThan(before[0]);
  stage.answered(false);
  frames(60);
  expect(stage.shows()[0]).toBeCloseTo(before[0], 0);
  expect(stage.heightOf('stop')).toBeCloseTo(y, 0);

  far();
  const opened = stage.shows(),
    draft = asked.at(-1)!;
  if (draft.do !== 'protect' || !draft.stop) throw new Error('it asked for no stop');
  const there = stage.yAt(Number(draft.stop));
  stage.answered(true);
  stopAt(draft.stop);
  heard();
  frames(60);
  expect(stage.shows()).toEqual(opened);
  expect(stage.heightOf('stop')).toBeCloseTo(there, 6);
});
// Catches: an end that can't be put beside a candle's high, and a line that was meant level and isn't.
it('snaps to what the candle did, lets go with Ctrl, and keeps a line level with Shift', () => {
  open();
  const at = (place: number, price: number): [number, number] => [stage.xAt(CANDLES[place]!.t), stage.yAt(price)],
    high = CANDLES[280]!.h;
  const [x, y] = at(280, high);
  stage.take('hray');
  pull([x, y + 4], [x, y + 4]);
  expect(drawn.at(-1)).toMatchObject({ as: 'hray' });
  expect(drawn.at(-1)!.at[0]).toEqual({ t: CANDLES[280]!.t, p: high });
  stage.take('hray');
  pull([x, y + 4], [x, y + 4], { ctrlKey: true });
  expect(drawn.at(-1)!.at[0]!.p).not.toBe(high);
  stage.take('extended');
  pull(at(250, 49_000), [x, stage.yAt(49_000) + 12], { shiftKey: true });
  const [a, b] = drawn.at(-1)!.at;
  expect(b!.p).toBe(a!.p);
  expect(b!.t).toBeGreaterThan(a!.t);
});
const key = (k: string, held: Partial<Parameters<Stage['key']>[0]> = {}): boolean =>
  stage.key({ key: k, shiftKey: false, metaKey: false, ctrlKey: true, ...held });
// Catches: a hidden line that still takes the press of the candles behind it, and a hide or a lock that Undo can't take back.
it('neither grabs nor holds what is hidden, and takes back a hide and a lock of all in one step', () => {
  const level = (id: string, p: number): Drawing => ({ id, shape: 'level', at: [{ t: 0, p }] });
  const all = [level('a', 49_600), level('b', 49_400)];
  open(all);
  stage.picked.set('a');
  stage.alterAll('hidden', true);
  expect(drawn.every((d) => d.hidden)).toBe(true);
  expect(stage.picked.read()).toBeNull();
  const y = stage.yAt(49_600);
  pull([200, y], [200, y + 30]);
  expect(drawn.map((d) => d.at[0]!.p)).toEqual([49_600, 49_400]);
  expect(key('z')).toBe(true);
  expect(drawn).toEqual(all);
  stage.alterAll('locked', true);
  pull([200, stage.yAt(49_600)], [200, stage.yAt(49_600) + 30]);
  expect(drawn.map((d) => d.at[0]!.p)).toEqual([49_600, 49_400]);
  key('z');
  expect(drawn).toEqual(all);
  // From the list: it is shown again, and stands in the picture.
  stage.alter('b', { hidden: true });
  stage.find('b');
  expect(drawn.find((d) => d.id === 'b')!.hidden).toBe(false);
  expect(stage.picked.read()).toBe('b');
});
// Catches: a line that is pasted on the chart of another market or of another person.
it('pastes a copy beside the first, and nothing where the first isn’t', () => {
  open([{ id: 'a', shape: 'level', at: [{ t: 0, p: 49_400 }] }]);
  expect(key('v')).toBe(false);
  stage.picked.set('a');
  expect(key('c')).toBe(true);
  expect(key('v')).toBe(true);
  expect(key('v')).toBe(true);
  expect(new Set(drawn.map((d) => d.at[0]!.p)).size).toBe(3);
  // The first may be hidden by now: what is pasted is seen.
  stage.alter(drawn.at(-1)!.id, { hidden: true });
  key('v');
  expect(drawn.map((d) => !!d.hidden)).toEqual([false, false, true, false]);
  stage.end();
  open([{ id: 'z', shape: 'level', at: [{ t: 0, p: 49_400 }] }]);
  expect(key('v')).toBe(false);
  expect(drawn).toHaveLength(1);
});
it('sets a Fibonacci extension in three presses', () => {
  open();
  stage.take('extension');
  for (const [place, price] of [
    [240, 48_600],
    [260, 49_600],
    [275, 49_100],
  ] as const)
    pull([stage.xAt(CANDLES[place]!.t), stage.yAt(price)], [stage.xAt(CANDLES[place]!.t), stage.yAt(price)]);
  expect(drawn).toHaveLength(1);
  expect(drawn[0]!.at.map((a) => Math.round(placeOf(CANDLES, a.t, '1h')))).toEqual([240, 260, 275]);
  expect(kindOf(drawn[0]!)).toBe('extension');
});
// Catches: a pitchfork whose point can't be put right, or that loses its two others while one is pulled.
it('sets a pitchfork in three presses, and each of its points and the whole can be pulled', () => {
  open();
  const there = [
    [245, 48_650],
    [260, 49_600],
    [275, 49_100],
  ] as const;
  const at = ([place, price]: readonly [number, number]): [number, number] => [stage.xAt(CANDLES[place]!.t), stage.yAt(price)];
  stage.take('pitchfork');
  for (const one of there) pull(at(one), at(one), { ctrlKey: true });
  expect(drawn).toHaveLength(1);
  expect(kindOf(drawn[0]!)).toBe('pitchfork');
  stage.take(null);
  for (const i of [0, 1, 2]) {
    const was = drawn[0]!.at,
      [x, y] = [stage.xAt(was[i]!.t), stage.yAt(was[i]!.p)];
    pull([x, y], [x, y + 25], { ctrlKey: true });
    expect(drawn[0]!.at[i]!.p).toBeLessThan(was[i]!.p);
    expect(drawn[0]!.at.filter((_, n) => n !== i)).toEqual(was.filter((_, n) => n !== i));
  }
  const was = drawn[0]!.at,
    [b, c] = [was[1]!, was[2]!],
    part = (one: number, two: number): number => one + (two - one) / 4,
    side: [number, number] = [part(stage.xAt(b.t), stage.xAt(c.t)), part(stage.yAt(b.p), stage.yAt(c.p))];
  pull(side, [side[0], side[1] + 20]);
  for (const i of [0, 1, 2]) expect(drawn[0]!.at[i]!.p).toBeLessThan(was[i]!.p);
});
// Catches: a path that can't be ended, that a hand which shakes ends too early, or whose last press leaves a second point or brings the view back.
it('takes a path through every point that is pressed, and ends it where the last one is pressed again, or with Enter', () => {
  open();
  const at = (place: number, price: number): [number, number] => [stage.xAt(CANDLES[place]!.t), stage.yAt(price)],
    turns = [at(240, 48_600), at(255, 49_600), at(265, 48_900), at(280, 49_700)],
    there = (d: Drawing): number[] => d.at.map((a) => Math.round(placeOf(CANDLES, a.t, '1h')));
  stage.take('path');
  for (const [x, y] of turns) pull([x, y], [x + 1, y + 6], { ctrlKey: true });
  expect(drawn).toEqual([]);
  pull(turns[3]!, turns[3]!, { ctrlKey: true });
  expect(drawn.map(there)).toEqual([[240, 255, 265, 280]]);
  expect(kindOf(drawn[0]!)).toBe('path');
  stage.take('path');
  for (const turn of turns.slice(0, 3)) pull(turn, turn, { ctrlKey: true });
  touch('pointermove', ...turns[3]!);
  expect(key('Enter', { ctrlKey: false })).toBe(true);
  expect(there(drawn[1]!)).toEqual([240, 255, 265]);
  expect(asked).toEqual([]);
});
// Catches: a pattern that ends one turn too early or too late.
it.each(['triangle', 'impulse', 'correction', 'xabcd'] as const)('sets %s with one press for each of its turns', (shape) => {
  open();
  const spots = SHAPES.find((s) => s.shape === shape)!.spots;
  stage.take(shape);
  for (let i = 0; i < spots; i++) {
    expect(drawn).toEqual([]);
    const there: [number, number] = [stage.xAt(CANDLES[240 + 8 * i]!.t), stage.yAt(i % 2 ? 49_500 : 48_700)];
    pull(there, there);
  }
  expect(drawn).toHaveLength(1);
  expect(drawn[0]!.at).toHaveLength(spots);
});
// Catches: a callout that stays empty, or whose words are asked for while the button is still down.
it('asks for the words of a callout once it stands, whether it was pressed or pulled', () => {
  open();
  stage.take('callout');
  pull([200, 200], [200, 200]);
  touch('pointermove', 260, 120);
  touch('pointerdown', 260, 120);
  expect([drawn.length, written.length]).toEqual([1, 0]);
  touch('pointerup', 260, 120);
  expect(written).toEqual([drawn[0]!.id]);
  stage.take('callout');
  pull([200, 250], [300, 300]);
  expect(written).toEqual(drawn.map((d) => d.id));
});
// Catches: words that are pulled and take the point they speak of along.
it('moves the words of a callout wherever they are taken, and leaves its tip on the candle', () => {
  const [tip, aside] = [
    { t: CANDLES[280]!.t, p: 49_600 },
    { t: CANDLES[265]!.t, p: 48_700 },
  ];
  open([{ ...begun('c', 'callout', [tip, aside]), words: 'Sweep of the high' }]);
  const [x, y] = [stage.xAt(aside.t) + 45, stage.yAt(aside.p)];
  pull([x, y], [x - 40, y + 20], { ctrlKey: false });
  expect(drawn[0]!.at[0]).toEqual(tip);
  expect(drawn[0]!.at[1]!.t).toBeLessThan(aside.t);
  expect(drawn[0]!.at[1]!.p).toBeLessThan(aside.p);
});
// Catches: a regression through other candles than the two that were pressed hold between them, or bands that aren't what the closes stray.
it('lays a regression through the closes between its two candles', () => {
  const fit = (from: number, to: number, log = false) => fitOf(SWINGS, '1h', from * HOUR, to * HOUR, log, () => false)!;
  const line = CANDLES.map((c, i) => ({ ...c, c: 100 + 2 * i })),
    straight = fitOf(line, '1h', 60 * HOUR, 10.4 * HOUR, false, () => false)!;
  expect([straight.from, straight.to, straight.at(30, 0), straight.at(30, 2), straight.explains].map((v) => +v.toFixed(3))).toEqual([
    10, 60, 160, 160, 1,
  ]);
  // Its swings are ten on each side of a line that rises by half a dollar an hour.
  const swings = fit(0, 599);
  expect(swings.at(300, 0)).toBeCloseTo(250, 1);
  expect(swings.at(300, 2) - swings.at(300, 0)).toBeCloseTo(20, 1);
  const grows = CANDLES.map((c, i) => ({ ...c, c: 100 * 1.01 ** i }));
  expect(fitOf(grows, '1h', 0, 100 * HOUR, true, () => false)!.at(50, 0)).toBeCloseTo(100 * 1.01 ** 50, 6);
  // What a replay doesn't show yet counts for nothing, and candles that aren't here are not left out in silence.
  expect(fitOf(line, '1h', 0, 99 * HOUR, false, (c) => c.t > 20 * HOUR)!.to).toBe(20);
  expect(fitOf(line.slice(50), '1h', 10 * HOUR, 99 * HOUR, false, () => false)).toBeNull();
});
// Catches: a line by hand that jumps to the candles, that stays on the glass when the chart is moved, or that Undo takes back piece by piece.
it('draws by hand where the hand was, keeps it on its candles, and takes it back in one step', () => {
  open();
  stage.take('brush');
  const way = Array.from({ length: 60 }, (_, i): [number, number] => [200 + 3 * i, 200 + 40 * Math.sin(i / 9)]);
  touch('pointermove', ...way[0]!);
  touch('pointerdown', ...way[0]!);
  for (const p of way.slice(1)) touch('pointermove', ...p);
  const spots = way.map(([x, y]) => ({ x, y, t: (x - stage.xAt(0)) / (stage.xAt(HOUR) - stage.xAt(0)) }));
  touch('pointerup', ...way.at(-1)!);
  expect(drawn).toHaveLength(1);
  const d = drawn[0]!;
  expect(kindOf(d)).toBe('brush');
  const far = (): number => {
    const line = strokeOn(d, { x: stage.xAt, y: stage.yAt });
    return Math.max(...line.map(([x, y]) => Math.min(...spots.map((s) => Math.hypot(x - stage.xAt(s.t * HOUR), y - s.y)))));
  };
  expect(far()).toBeLessThan(1);
  // Pressed without a move it draws nothing and stays in the hand.
  stage.take('brush');
  pull([300, 100], [300, 100]);
  expect(drawn).toHaveLength(1);
  stage.take(null);
  // Pulled along, its shape is the same to the last figure.
  const [x, y] = strokeOn(d, { x: stage.xAt, y: stage.yAt })[3]!;
  pull([x, y], [x, y + 30]);
  const now = drawn[0]!;
  expect(now.run).toBe(d.run);
  expect(now.at[0]!.p).toBeLessThan(d.at[0]!.p);
  expect(now.at[1]!.p - now.at[0]!.p).toBeCloseTo(d.at[1]!.p - d.at[0]!.p, 6);
  stage.undo();
  expect(drawn).toEqual([d]);
  stage.undo();
  expect(drawn).toEqual([]);
});
// Catches: a right click that takes its price from a hidden VWAP, a line nobody sees, and not from where it was pressed.
it('gives the price of a VWAP that is shown, and none of one that is hidden', () => {
  open([begun('v', 'vwap', [{ t: CANDLES[250]!.t, p: 49_000 }])]);
  const d = drawn[0]!,
    run = stage.vwapOf(d);
  if (typeof run === 'string') throw new Error(run);
  const [x, y] = [stage.xAt(CANDLES[280]!.t), stage.yAt(run.mean[280]!)];
  expect(stage.lineNear(x, y)).not.toBeNull();
  stage.alter('v', { hidden: true });
  expect(stage.lineNear(x, y)).toBeNull();
});
