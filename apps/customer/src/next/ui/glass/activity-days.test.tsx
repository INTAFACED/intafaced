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
const pictures = new Map<HTMLCanvasElement, number[]>();
let root: Root, box: HTMLElement;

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
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const laid: number[] = [];
    let strength = 0;
    return {
      clearRect: () => void pictures.set(this, ((laid.length = 0), laid)),
      createLinearGradient: () => ({ addColorStop: (_: number, c: string) => (strength = Number(/,([\d.]+)\)$/.exec(c)![1])) }),
      beginPath() {},
      roundRect() {},
      fill: () => void laid.push(strength),
    } as never;
  });
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  pictures.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Five weeks with so many trades on each day, every third of them lost. */
function calendar(each: number) {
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
          result: i % 3 === 2 ? '-4' : '9',
          closedAt: at + i * 1000,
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
