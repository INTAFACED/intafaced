// @vitest-environment happy-dom
/** How often Home works out the whole account at every price, on the phone and on the computer. TEST figures. */
import { act, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Change, Dec, Known, Live, Market, Order, Plug, Point, Position, Quote } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { Hero } from '../glass/hero.tsx';
import { Scrub } from '../phone/scrub.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const NOW = Date.UTC(2026, 11, 27, 12);

/** A live value that the test sets. */
function told<T>(first: Known<T> = { is: 'loading' }) {
  let now = first;
  const all = new Set<() => void>();
  return {
    live: { read: () => now, watch: (f) => (all.add(f), () => void all.delete(f)) } as Live<T>,
    say(value: T): void {
      now = { is: 'known', value, at: Date.now() };
      for (const f of Array.from(all)) f();
    },
  };
}
/** Takes every stroke of a pen, and draws nothing. */
const paper = (): unknown =>
  new Proxy(
    {},
    { get: (_, name) => (name === 'measureText' ? () => ({ width: 20 }) : () => ({ addColorStop: () => {} })), set: () => true },
  );

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(paper as never);
  for (const [name, px] of [
    ['clientWidth', 390],
    ['clientHeight', 300],
    ['offsetWidth', 390],
    ['offsetHeight', 300],
  ] as const)
    vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(px);
  vi.stubGlobal('Path2D', function () {
    return paper();
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly heard: (all: unknown[]) => void) {}
      observe(target: Element): void {
        this.heard([{ target, contentRect: { width: 390, height: 300 } }]);
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'fonts');
});

const trade = (stop: Dec | null) =>
  partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '0.02',
    mark: '50000',
    value: '1000',
    profit: '0',
    stop: stop ? partial<NonNullable<Position['stop']>>({ trigger: stop }) : null,
    target: null,
  });
const line = (now: number): readonly Point[] => Array.from({ length: 30 }, (_, i) => ({ t: NOW - (29 - i) * 3_000_000, v: now - 30 + i }));

function home(Page: ComponentType) {
  const account = told<Account>(),
    positions = told<readonly Position[]>(),
    orders = told<readonly Order[]>(),
    worth = told<readonly Point[]>(),
    quotes = told<Readonly<Record<string, Quote>>>();
  /** What it does to the one trade there, and how often somebody asked. */
  const whatIf = vi.fn((prices: Readonly<Record<string, Dec>>) => {
    const change = String((Number(prices['BTC-PERP']) - 50_000) * 0.02);
    return { equity: null, change, openProfit: change, free: null, positions: [] };
  });
  const plug = partial<Plug>({
    who: told({ is: 'known', value: { as: 'person', name: null, blocked: null }, at: NOW }).live as Plug['who'],
    account: account.live,
    positions: positions.live,
    orders: orders.live,
    quotes: quotes.live,
    holdings: told({ is: 'known', value: [], at: NOW }).live as Plug['holdings'],
    markets: told<readonly Market[]>({ is: 'known', value: [], at: NOW }).live,
    events: told({ is: 'known', value: [], at: NOW }).live as Plug['events'],
    fills: told({ is: 'known', value: [], at: NOW }).live as Plug['fills'],
    trades: told({ is: 'known', value: [], at: NOW }).live as Plug['trades'],
    worth: () => worth.live,
    change: () => told<Change>().live,
    candles: () => ({ ...told<never>().live, older: () => Promise.resolve(false) }),
    whatIf,
  });
  const times = new Times(plug),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times })}>
        <Page />
      </HouseIs.Provider>,
    ),
  );
  const rest = (ms = 1_000): void => act(() => void vi.advanceTimersByTime(ms));
  /** The account in four parts, each drawn before the next one is there. */
  const comes = (): void => {
    const say = (run: () => void): void => {
      act(run);
      act(() => void vi.advanceTimersByTime(20));
    };
    say(() => {
      account.say(partial<Account>({ equity: '1000', everything: '1000' }));
      positions.say([trade(null)]);
    });
    say(() => quotes.say({ 'BTC-PERP': partial<Quote>({ mark: '50000' }) }));
    say(() => worth.say(line(1000)));
    say(() => {
      orders.say([]);
      positions.say([trade('45000')]);
      account.say(partial<Account>({ equity: '1100', everything: '1100' }));
    });
  };
  return { account, positions, orders, worth, times, box, whatIf, rest, comes, end: () => act(() => root.unmount()) };
}
const PAGES = [
  // Every percent, and on the computer one on both sides of the stop as well.
  ['phone', Scrub, 41],
  ['computer', Hero, 43],
] as const;

// Catches: the whole account worked out at fifty prices after each part that came, while the page was still being built.
test.each(PAGES)('on the %s an account that comes in in four parts is worked out once, at the end', (_, Page, points) => {
  const at = home(Page);
  at.comes();
  at.rest();
  expect(at.whatIf).toHaveBeenCalledTimes(points);
  // The same said again, as each new read does, is no other account.
  act(() => {
    at.orders.say(at.orders.live.read().is === 'known' ? (at.orders.live.read() as { value: readonly Order[] }).value : []);
    at.worth.say(line(1000));
  });
  at.rest();
  expect(at.whatIf).toHaveBeenCalledTimes(points);
  // Another stop and another total are.
  act(() => {
    at.positions.say([trade('46000')]);
    at.account.say(partial<Account>({ equity: '1300', everything: '1300' }));
  });
  at.rest();
  expect(at.whatIf).toHaveBeenCalledTimes(2 * points);
  at.end();
});

// Catches: a line that waits for orders that never come.
test.each(PAGES)('on the %s the line stands without the orders when they stay away', (_, Page) => {
  const at = home(Page);
  act(() => {
    at.account.say(partial<Account>({ equity: '1000', everything: '1000' }));
    at.positions.say([trade(null)]);
    at.worth.say(line(1000));
  });
  at.rest(20);
  expect(at.whatIf).not.toHaveBeenCalled();
  at.rest(600);
  expect(at.whatIf).toHaveBeenCalledTimes(41);
  at.end();
});

// Catches: whoever points before the line is made reads nothing, or waits for it.
test.each(PAGES)('on the %s whoever points before it is made has the exact figure at once', (_, Page) => {
  const at = home(Page);
  act(() => {
    at.account.say(partial<Account>({ equity: '1000', everything: '1000' }));
    at.positions.say([trade(null)]);
    at.worth.say(line(1000));
  });
  expect(at.whatIf).not.toHaveBeenCalled();
  act(() => {
    at.times.put({ is: 'if', move: -0.1 }, true);
    vi.advanceTimersByTime(17);
  });
  // 0.02 BTC at 50,000 that falls by a tenth: 100 of the 1,000.
  expect(at.box.textContent).toMatch(/−\$100/);
  at.end();
});

// Catches: the whole account worked out at every price again because a finger came, crossed the middle or left, while nothing in it had changed.
test.each(PAGES)('on the %s a finger on the line asks only for the price it stands on', (_, Page, points) => {
  const at = home(Page);
  at.comes();
  at.rest();
  at.whatIf.mockClear();
  for (const moment of [{ is: 'if', move: -0.1 }, { is: 'if', move: 0.1 }, { is: 'now' }] as const) {
    act(() => at.times.put(moment, true));
    at.rest(100);
  }
  expect(at.whatIf.mock.calls.length).toBeGreaterThan(0);
  expect(at.whatIf.mock.calls.length).toBeLessThan(points);
  at.end();
});
