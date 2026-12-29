// @vitest-environment happy-dom
/** The calendar of Activity on an account that trades a lot. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug, Trade } from '../../plug.ts';
import type { Day } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Days, type Shown } from './activity-days.tsx';
import { NOTHING, RoomIs, keyDay, openLamp, plusDays } from './activity-look.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const W = 160,
  H = 80,
  FROM = new Date(2026, 10, 30).getTime();
/** How strong each block was laid down since the canvas was last wiped, in the order of the trades. */
const pictures = new Map<HTMLCanvasElement, number[]>(),
  /** Where the coins of a picture were laid since then. */ faces = new Map<HTMLCanvasElement, [x: number, y: number][]>();
let root: Root, box: HTMLElement;
/** How large the calendar is on the page, and what tells it when that changes. */
let page = { w: 0, h: 0 },
  resized: (() => void)[] = [];

beforeEach(() => {
  // A Sunday evening: all 35 days have come.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 3, 18) });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly tell: ResizeObserverCallback;
      constructor(tell: ResizeObserverCallback) {
        this.tell = tell;
      }
      observe(target: Element): void {
        if (target instanceof HTMLCanvasElement)
          this.tell(
            [partial<ResizeObserverEntry>({ target, contentRect: partial<DOMRectReadOnly>({ width: W, height: H }) })],
            this as never,
          );
        else resized.push(() => this.tell([], this as never));
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const laid: number[] = [];
    let strength = 0;
    return {
      clearRect: () => (faces.set(this, []), void pictures.set(this, ((laid.length = 0), laid))),
      createLinearGradient: () => ({ addColorStop: (_: number, c: string) => (strength = Number(/,([\d.]+)\)$/.exec(c)![1])) }),
      drawImage: (_: unknown, x: number, y: number) => void faces.get(this)?.push([x, y]),
      arc() {},
      stroke() {},
      fillText() {},
      beginPath() {},
      roundRect() {},
      fill: () => void laid.push(strength),
    } as never;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => page.w);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => page.h);
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  pictures.clear();
  faces.clear();
  page = { w: 0, h: 0 };
  resized = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Five weeks with so many trades on each day, every third of them lost. */
function calendar(each: number, results = ['9', '9', '-4'], when = (i: number): number => i * 1000) {
  const days = new Map<string, Day>(),
    trades = new Map<string, Trade[]>(),
    lamp = openLamp(),
    won = each - Math.floor(each / 3);
  for (let d = 0; d < 35; d++) {
    const at = plusDays(FROM, d);
    days.set(keyDay(at), partial<Day>({ at, booked: '12.5', cents: '12.5', won, lost: each - won }));
    trades.set(
      keyDay(at),
      Array.from({ length: each }, (_, i) =>
        partial<Trade>({
          id: `${d}-${i}`,
          market: 'ETH-PERP',
          side: 'long',
          result: results[i % results.length]!,
          closedAt: at + when(i),
          ended: 'by hand',
        }),
      ),
    );
  }
  const s: Shown = { from: FROM, rows: 5, days, trades, weeks: new Map(), ahead: false },
    plug = partial<Plug>({ markets: still({ is: 'known', value: [], at: 0 }) });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <RoomIs.Provider value={{ look: NOTHING, put: () => {}, lamp }}>
          <Days s={s} left={[]} checking={false} turn={null} why={null} />
        </RoomIs.Provider>
      </HouseIs.Provider>,
    ),
  );
  return { lamp, won };
}
const said = (): string[] => [...box.querySelectorAll('[data-day]')].map((d) => d.getAttribute('aria-label')!);

// Catches: five thousand trades standing as ten thousand parts of the page, laid out anew while the glass moves (#19977), and a day losing some of them for it.
test('days of thousands of trades are one picture each, with every trade, its light, its words and the totals', () => {
  const { lamp, won } = calendar(143),
    ink = [...box.querySelectorAll('canvas')];
  expect(ink).toHaveLength(35);
  expect(box.querySelectorAll('.a-blocks i')).toHaveLength(0);
  expect(box.querySelectorAll('*').length).toBeLessThan(600);
  expect(ink.map((c) => pictures.get(c)!.length)).toEqual(Array(35).fill(143));
  expect(said()).toHaveLength(35);
  for (const day of said()) expect(day).toContain(`+$12.50, ${won} of 143 won`);

  const before = [...pictures.get(ink[3]!)!];
  act(() => lamp.light({ key: 'one', ids: new Set(['3-70']) }, true));
  const after = pictures.get(ink[3]!)!;
  expect(after[70]).toBe(before[70]);
  expect(after.filter((a, i) => a < before[i]! * 0.2)).toHaveLength(142);
  expect(Math.max(...pictures.get(ink[4]!)!)).toBeLessThan(0.2);
  act(() => lamp.light(null, true));
  expect(pictures.get(ink[3]!)).toEqual(before);

  const over = (x: number): string => {
    const e = new PointerEvent('pointermove', { bubbles: true });
    Object.defineProperty(e, 'offsetX', { value: x });
    act(() => void ink[0]!.dispatchEvent(e));
    return ink[0]!.title;
  };
  expect(over(0.1)).toBe('ETH long +$9.00, by hand');
  expect(over(W - 0.1)).toBe('ETH long +$9.00, by hand');
  expect(over(W + 1)).toBe('');
});

test('a day of forty trades or fewer keeps a block for each', () => {
  const { lamp, won } = calendar(40);
  expect(box.querySelector('canvas')).toBeNull();
  expect(box.querySelectorAll('.a-blocks i')).toHaveLength(35 * 40);
  expect(said()[0]).toContain(`+$12.50, ${won} of 40 won`);
  act(() => lamp.light({ key: 'one', ids: new Set(['3-7']) }, true));
  expect(box.querySelectorAll('.a-blocks i.on')).toHaveLength(1);
});

/** Makes each day this many px wide and 200 px tall, as a window that is drawn larger or smaller does. */
const widen = (day: number): void => {
  page = { w: Math.ceil(day * 7.86 + 49), h: 5 * 200 + 4 * 7 };
  act(() => resized.forEach((tell) => tell()));
};
const drawnAs = (): string => {
  const of = box.querySelector('.a-day .a-blocks')!;
  return of.matches('.hours') ? 'clock' : of.matches('.crowd') ? 'crowd' : 'blocks';
};
// Catches: a wide day losing its hours and coins though all of them fit, or piling them up at its left edge where they don't (#20010).
// 24 px of a day are its padding; a small trade takes the 17 px of its coin, and 5 px part it from the next one.
test.each([
  ['41 small trades', 41, ['0.01', '-0.01'], 24 + 41 * 22 - 5, 'crowd'],
  ['25 small trades', 25, ['0.01', '-0.01'], 24 + 25 * 22 - 5, 'blocks'],
  ['40 small trades', 40, ['0.01', '-0.01'], 24 + 40 * 22 - 5, 'blocks'],
  // The largest result is 0.22 * 0.8 of a day wide, and five of those, four gaps and the padding are the whole day.
  ['5 large results', 5, ['900'], (24 + 4 * 5) / (1 - 5 * 0.22 * 0.8), 'blocks'],
])('%s keep the clock exactly as long as all of them fit', (_, each, results, fits, narrow) => {
  const { lamp } = calendar(each, results);
  widen(fits + 0.2);
  expect(drawnAs()).toBe('clock');
  const day = box.querySelector('.a-day')!,
    stand = [...day.querySelectorAll<HTMLElement>('.hours > i')].map((i) => [parseFloat(i.style.left), parseFloat(i.style.width)]);
  expect(stand).toHaveLength(each);
  expect(day.querySelectorAll('.hours > i > .face')).toHaveLength(each);
  expect([...day.querySelectorAll('.hours small')].map((h) => h.textContent)).toEqual(['6:00', '12:00', '18:00']);
  expect(day.querySelector<HTMLElement>('.hours > i')!.title).toMatch(/^ETH long \+\$(0\.01|900\.00), by hand$/);
  stand.reduce((end, [left, width]) => (expect(left).toBeGreaterThanOrEqual(end - 0.01), left! + width! + 5), 0);
  act(() => lamp.light({ key: 'one', ids: new Set(['0-3']) }, true));
  expect(day.querySelectorAll('.hours > i.on')).toHaveLength(1);

  widen(fits - 0.3);
  expect(drawnAs()).toBe(narrow);
  widen(fits + 0.2);
  expect(drawnAs()).toBe('clock');
  expect(box.querySelectorAll('.a-day .hours > i.on')).toHaveLength(1);
});

/** What the hand rests on at this place of the first day's clock. */
const under = (x: number, y: number): string => {
  const of = box.querySelector<HTMLElement>('.a-day .dense')!;
  act(() => void of.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y })));
  return of.title;
};
const HOUR = 3_600_000;
// Catches: a busy day on a wide screen losing its hours and coins, or its trades lying together at the left edge instead of at their times (#20016).
test.each([
  ['30', 'blocks'],
  ['98', 'crowd'],
])('a wide day of %s trades keeps its hours, and each trade its time, its words and its own coin when it shines', (many, below) => {
  const each = Number(many),
    // the last twenty ended in one moment, at 18:00
    { lamp, won } = calendar(each, ['9', '9', '-4'], (i) => (i < each - 20 ? (i * 17 * HOUR) / (each - 20) : 18 * HOUR));
  widen(414);
  const day = box.querySelector('.a-day')!;
  expect(day.querySelectorAll('.dense')).toHaveLength(1);
  expect(drawnAs()).toBe(below);
  expect([...day.querySelectorAll('.dense small')].map((h) => h.textContent)).toEqual(['6:00', '12:00', '18:00']);
  expect(day.querySelectorAll('canvas.coins')).toHaveLength(1);
  expect(said()[0]).toContain(`+$12.50, ${won} of ${each} won`);
  // 390 px are the day: 18:00 is at 292.5, and nothing ended after it
  const line = Number(/^([\d.]+)%$/.exec(box.querySelector<HTMLElement>('.a-days')!.style.getPropertyValue('--zero'))![1]) * 1.4;
  expect(under(292.5, line - 2)).toBe('ETH long +$9.00, by hand');
  expect(under(292.5, line + 2)).toBe('ETH long −$4.00, by hand');
  expect(under(360, line)).toBe('');

  for (const i of [0, each - 20, each - 1]) {
    act(() => lamp.light({ key: 'one', ids: new Set([`0-${i}`]) }, true));
    const coin = [...day.querySelectorAll<HTMLElement>('.shining > span')];
    expect(coin).toHaveLength(1);
    expect(coin[0]!.querySelectorAll('.face')).toHaveLength(1);
    const mid = parseFloat(coin[0]!.style.left) + 7.5;
    if (i) expect(Math.abs(mid - 292.5)).toBeLessThan(5);
    else expect(mid).toBe(7.5);
  }
  act(() => lamp.light(null, true));
  expect(box.querySelectorAll('.shining')).toHaveLength(0);
  expect(box.querySelectorAll('.a-days *').length).toBeLessThan(each > 40 ? 1000 : 35 * (each * 2 + 25));

  widen(200);
  expect(day.querySelector('.dense')).toBeNull();
  widen(414);
  expect(day.querySelector('.dense')).not.toBeNull();
});

// Catches: a wide day 200 px tall without a single coin, because its blocks took all the room there was (#20028).
test.each([
  ['spread over the day', (i: number) => (i * (24 * HOUR - 1000)) / 97, 10],
  ['all at noon', () => 12 * HOUR, 2],
])('98 mixed trades on a short wide day show coins at rest, %s', (_, when, least) => {
  calendar(98, ['-4', '9', '9'], when);
  widen(414);
  const at = faces.get(box.querySelector<HTMLCanvasElement>('.a-day canvas.coins')!)!;
  expect(at.length).toBeGreaterThanOrEqual(least);
  // the clock is 140 px of those 200, and a coin 15
  for (const [, y] of at) expect(y >= 0 && y + 15 <= 140).toBe(true);
});
