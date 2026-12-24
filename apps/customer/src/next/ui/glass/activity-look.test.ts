import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openLamp, type Lit } from './activity-look.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const trade = (id: string): Lit => ({ key: id, ids: new Set([id]) });
const lamp = () => {
  const one = openLamp(),
    told: (string | null)[] = [];
  one.watch(() => told.push(one.read()?.key ?? null));
  return { one, told };
};

// Catches: the whole room drawn again at every line that passes under the pointer. On a wide screen a scroll through Activity then stood still for a third of a second at a time.
it('shines only where the hand comes to rest', () => {
  const { one, told } = lamp();
  for (let i = 0; i < 40; i++) {
    one.light(null);
    one.light(trade(`t${i}`));
    vi.advanceTimersByTime(16);
  }
  expect(told).toEqual([]);
  vi.advanceTimersByTime(100);
  expect(told).toEqual(['t39']);
  one.light(null);
  vi.advanceTimersByTime(100);
  expect(told).toEqual(['t39', null]);
});

// Catches: somebody who walks the list with the arrow keys, and sees the day of the line before.
it('follows the keyboard at once, and the line that was left says nothing more', () => {
  const { one, told } = lamp();
  one.light(trade('a'), true);
  expect(told).toEqual(['a']);
  one.light(null);
  one.light(trade('b'), true);
  vi.advanceTimersByTime(1000);
  expect(told).toEqual(['a', 'b']);
});
