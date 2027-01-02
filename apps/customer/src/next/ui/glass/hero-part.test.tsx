// @vitest-environment happy-dom
/** The line of what everything was worth, while a place can't be read. What is drawn lies in a canvas, so the pen is listened to. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Change, Known, Live, Plug, Point } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { Scrub } from '../phone/scrub.tsx';
import type { Span } from '../sheet/moment.ts';
import { Hero } from './hero.tsx';

const partial = <T,>(some: Partial<T>): T => some as T;
const NOW = Date.UTC(2027, 0, 2, 12),
  WIDE = 1000;
const fixed = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: NOW };
  return { read: () => known, watch: () => () => {} };
};

/** The corners of the lines drawn last, and the words beside them. */
let corners: { x: number; y: number }[][] = [],
  words: string[] = [];
class Path {
  all: { x: number; y: number }[] = [];
  moveTo = (x: number, y: number): void => void this.all.push({ x, y });
  lineTo = this.moveTo;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('Path2D', Path);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly told: ResizeObserverCallback;
      constructor(told: ResizeObserverCallback) {
        this.told = told;
      }
      observe = (target: Element): void => this.told([partial<ResizeObserverEntry>({ target })], partial<ResizeObserver>({}));
      disconnect = (): void => {};
      unobserve = (): void => {};
    },
  );
  for (const [name, px] of [
    ['clientWidth', WIDE],
    ['offsetWidth', WIDE],
    ['clientHeight', 300],
    ['offsetHeight', 300],
  ] as const)
    vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(px);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, WIDE, 300));
  let path = new Path();
  const pen = new Proxy({} as Record<string, unknown>, {
    get: (kept, name: string) =>
      name in kept
        ? kept[name]
        : ({
            clearRect: () => {
              corners = [];
              words = [];
            },
            beginPath: () => void (path = new Path()),
            moveTo: (x: number, y: number) => path.moveTo(x, y),
            lineTo: (x: number, y: number) => path.lineTo(x, y),
            stroke: (of: Path = path) => void corners.push(of.all),
            measureText: (text: string) => ({ width: text.length * 6 }),
            createLinearGradient: () => ({ addColorStop: () => undefined }),
            fillText: (text: string) => void words.push(text),
          }[name] ?? (() => undefined)),
    set: (kept, name: string, value) => {
      kept[name] = value;
      return true;
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'fonts');
});

const LONG = { day: 1, week: 7, month: 30, year: 365 } as const;
// Catches: with three places unread the line ran at $28,800 and fell to $9,619 at now, as if two thirds of the money were lost (the beta, #23726).
test.each(
  (['laptop', 'phone'] as const).flatMap((on) => (Object.keys(LONG) as (Span & keyof typeof LONG)[]).map((span) => [on, span] as const)),
)('while a place is missing, the line on the %s ends before the smaller total (%s)', (on, span) => {
  const step = (LONG[span] * 86_400_000) / 200,
    worth = fixed<readonly Point[]>(
      Array.from({ length: 200 }, (_, i) => ({ t: i === 199 ? NOW : NOW - 300_000 - (198 - i) * step, v: 28_800 + (i % 7) * 40 })),
    ),
    none = '0',
    change = fixed<Change>({
      from: '28800',
      to: '28800',
      deposits: none,
      withdrawals: none,
      trading: none,
      coins: none,
      funding: none,
      fees: none,
    });
  let now: Known<Account>;
  const told = new Set<() => void>(),
    reads = (account: Partial<Account>): void => {
      now = { is: 'known', value: partial<Account>(account), at: NOW };
      for (const f of [...told]) f();
    },
    plug = partial<Plug>({
      who: fixed({ as: 'person', name: null, blocked: null }),
      worth: () => worth,
      change: () => change,
      account: {
        read: () => now,
        watch: (f) => {
          told.add(f);
          return () => void told.delete(f);
        },
      },
      holdings: fixed([]),
      positions: fixed([]),
      orders: fixed([]),
      markets: fixed([]),
      quotes: fixed({}),
      events: fixed([]),
      fills: fixed([]),
      trades: fixed([]),
    });
  reads({ everything: '9619.17', part: true });
  const times = new Times(plug),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    /** The longest of them is the past. */ past = () => corners.reduce((a, b) => (b.length > a.length ? b : a), []),
    dot = () => box.querySelector('.line-dot, .s-dot');
  times.line.reach(span);
  act(() =>
    root.render(<HouseIs.Provider value={partial<House>({ plug, times })}>{on === 'laptop' ? <Hero /> : <Scrub />}</HouseIs.Provider>),
  );
  try {
    act(() => void vi.advanceTimersByTime(100));
    const part = past(),
      heights = part.map(({ y }) => y);
    expect(part.length).toBeGreaterThan(50);
    // The last one is no fall, and the scale is that of the line: its quiet waves still fill a good part of it.
    expect(heights.at(-1)!).toBeLessThanOrEqual(Math.max(...heights.slice(0, -1)));
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(15);
    expect(words.filter((said) => /^\$(9|1\d|2[0-7]),/.test(said))).toEqual([]);
    expect(dot()).toBeNull();

    act(() => reads({ everything: '28900' }));
    act(() => void vi.advanceTimersByTime(100));
    // Every place is read: it runs to now again by itself.
    expect(past().at(-1)!.x).toBeGreaterThan(part.at(-1)!.x);
    expect(dot()).not.toBeNull();
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});
