// @vitest-environment happy-dom
/** A button says itself that it waits for a price. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Known, Live, Plug, Quote } from '../../plug.ts';
import { Fresh, LONG_MS, Now } from './fresh.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(first: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = next;
      all.forEach((tell) => tell());
    },
  };
}
const AT = new Date(2026, 11, 25, 16, 37).getTime();
beforeEach(() => void vi.useFakeTimers({ now: AT }));
afterEach(() => void vi.useRealTimers());

// Catches: "49,836 now" on an old price during the first ten seconds, and a plain "Review" while no price had come for a long time (25 Dec 2026).
test('an old price names its time at once, the button waits ten seconds, and both take it back with the first new one', () => {
  const value = partial<Quote>({ mark: '49836' }),
    quote = cell<Quote>({ is: 'known', value, at: AT }),
    plug = partial<Plug>({ quote: () => quote });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Fresh market="BTC-PERP">Review</Fresh> <Now market="BTC-PERP" />
      </HouseIs.Provider>,
    ),
  );
  const passes = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  passes(LONG_MS * 3);
  expect(box.textContent).toBe('Review now');
  act(() => quote.set({ is: 'old', value, at: AT }));
  expect(box.textContent).toBe('Review at 16:37');
  passes(LONG_MS - 100);
  expect(box.textContent).toBe('Review at 16:37');
  passes(200);
  expect(box.textContent).toBe('Needs a fresh price at 16:37');
  // A remembered price from another day carries its day too.
  act(() => quote.set({ is: 'old', value, at: AT - 23 * 3_600_000 }));
  expect(box.textContent).toBe('Needs a fresh price at 24 Dec, 17:37');
  act(() => quote.set({ is: 'known', value, at: AT + 60_000 }));
  expect(box.textContent).toBe('Review now');
  act(() => root.unmount());
});
