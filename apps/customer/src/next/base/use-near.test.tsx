// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live } from '../plug';
import { useNear } from './use-live.ts';

let sees: (near: boolean) => void = () => undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(tell: (all: { target: Element; isIntersecting: boolean }[]) => void) {
        this.observe = (target) => void (sees = (isIntersecting) => tell([{ target, isIntersecting }]));
      }
      observe: (target: Element) => void;
      unobserve() {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: a row that is scrolled into sight and shows the price of a moment ago, or never hears of one again.
it('shows the newest price of a row the moment it comes near, and once a second while it is out of sight', async () => {
  let now: Known<number> = { is: 'known', value: 1, at: 0 };
  const all = new Set<() => void>();
  const price: Live<number> = { read: () => now, watch: (tell) => (all.add(tell), () => void all.delete(tell)) };
  const comes = (value: number) =>
    act(() => {
      now = { is: 'known', value, at: 0 };
      for (const tell of all) tell();
    });
  function Row() {
    const row = useRef<HTMLDivElement>(null),
      [one] = useNear(price, row);
    return createElement('div', { ref: row }, 'value' in one ? one.value : '');
  }
  const room = document.createElement('div');
  room.className = 'scroll';
  const root = createRoot(room);
  await act(() => root.render(createElement(Row)));
  await comes(2);
  expect(room.textContent).toBe('2');
  act(() => sees(false));
  await comes(3);
  await comes(4);
  expect(room.textContent).toBe('2');
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(room.textContent).toBe('4');
  await comes(5);
  expect(room.textContent).toBe('4');
  act(() => sees(true));
  expect(room.textContent).toBe('5');
  await comes(6);
  expect(room.textContent).toBe('6');
  act(() => root.unmount());
  expect(all.size).toBe(0);
});
