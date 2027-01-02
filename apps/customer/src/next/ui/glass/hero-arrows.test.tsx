// @vitest-environment happy-dom
/** The line of what everything was worth, by the arrow keys. What a screen reader reads is the moment that is drawn (#19446). TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Change, Known, Live, Plug, Point } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { stamp } from '../sheet/moment.ts';
import { Hero } from './hero.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const NOW = Date.UTC(2026, 11, 24, 12);
const fixed = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: NOW };
  return { read: () => known, watch: () => () => {} };
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  // happy-dom loads no letters.
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'fonts');
});

// Catches: at 11:42 a screen reader heard 11:51, the moment before, because the words came from what the last frame had drawn.
test.each([
  ['that went up', (i: number) => 1000 + i],
  ['that stood still', () => 1000],
])('after each arrow the value of a line %s says the moment it stands on', (_, worthAt) => {
  const worth = fixed<readonly Point[]>(Array.from({ length: 200 }, (_, i) => ({ t: NOW - (199 - i) * 500_000, v: worthAt(i) }))),
    change = fixed<Change>({
      from: '1000',
      to: '1000',
      deposits: '0',
      withdrawals: '0',
      trading: '0',
      coins: '0',
      funding: '0',
      fees: '0',
    }),
    plug = partial<Plug>({
      who: fixed({ as: 'person', name: null, blocked: null }),
      worth: () => worth,
      change: () => change,
      account: fixed(partial<Account>({ everything: '1000' })),
      holdings: fixed([]),
      positions: fixed([]),
      orders: fixed([]),
      markets: fixed([]),
      quotes: fixed({}),
      events: fixed([]),
      fills: fixed([]),
      trades: fixed([]),
    }),
    times = new Times(plug),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  times.line.reach('day');
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times })}>
        <Hero />
      </HouseIs.Provider>,
    ),
  );
  const line = box.querySelector<HTMLElement>('[data-row=line]')!,
    heard = new Set<string | null>();
  expect(line.getAttribute('aria-valuetext')).toBe('Now');
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowRight']) {
    act(() => void line.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    const m = times.line.moment;
    if (m.is !== 'then') throw new Error('the arrow left the past');
    const says = stamp(m.t, 'day');
    // At the press, and still once the picture has followed.
    expect(line.getAttribute('aria-valuetext')).toBe(says);
    act(() => void vi.advanceTimersByTime(50));
    expect(line.getAttribute('aria-valuetext')).toBe(says);
    expect(times.word()).toBe(says);
    heard.add(says);
  }
  expect(heard.size).toBe(3);
  // Right of now it is a move of every price.
  act(() => times.line.now());
  expect(line.getAttribute('aria-valuetext')).toBe('Now');
  act(() => void line.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(line.getAttribute('aria-valuetext')).toMatch(/^If everything (rises|falls) 1%$/);
  act(() => root.unmount());
  times.close();
  box.remove();
});

// Catches: the first money of a new account said nowhere beside the total it made jump, or twice, under the total and on the line (#23523).
test.each([
  [1, true],
  [200, false],
])('with %i points of a past the total itself says what came: %s', (points, says) => {
  let list: Live<unknown> = fixed({ lines: [], coming: ['Your latest transfers are still loading'] });
  const worth = fixed<readonly Point[]>(Array.from({ length: points }, (_, i) => ({ t: NOW - (points - 1 - i) * 400_000, v: 11_000 }))),
    came = {
      id: 'first',
      at: NOW - 60_000,
      what: 'deposit',
      words: 'USDC received',
      amount: '1000',
      effect: '1000',
      fee: '0',
      state: 'done',
    },
    plug = partial<Plug>({
      who: fixed({ as: 'person', name: null, blocked: null }),
      worth: () => worth,
      change: () =>
        fixed({ from: '0', to: '11000', deposits: '11000', withdrawals: '0', trading: '0', coins: '0', funding: '0', fees: '0' }),
      account: fixed(partial<Account>({ everything: '11000' })),
      holdings: fixed([]),
      positions: fixed([]),
      orders: fixed([]),
      markets: fixed([]),
      quotes: fixed({}),
      events: fixed([]),
      fills: fixed([]),
      trades: fixed([]),
      money: { activity: () => list, places: fixed([]), moves: fixed([]), gaps: fixed([]) } as never,
    }),
    times = new Times(plug),
    box = document.createElement('div'),
    root = createRoot(box),
    house = partial<House>({ plug, times }),
    under = (instead?: React.ReactNode) => {
      act(() =>
        root.render(
          <HouseIs.Provider value={house}>
            <Hero instead={instead} />
          </HouseIs.Provider>,
        ),
      );
      return box.querySelector('.hero-sum p')!.textContent;
    };
  times.line.reach('day');
  // The money lies there before its list tells of it.
  expect(under()!.includes('Your latest transfers are still loading')).toBe(says);
  list = fixed({ lines: [{ ...came, where: 'wallet' }] });
  const words = '+$1,000 added to your wallet';
  expect(under()!.includes(words)).toBe(says);
  // Where somebody new has the two doors instead of a line, only the total can say it.
  expect(under(<i />)).toContain(words);
  act(() => root.unmount());
});
