// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { paceStartsAfresh, pacedPaint, PAINT_GAP_MS, PRESS_FIRST_MS } from './paint-pace';

beforeEach(() => {
  vi.useFakeTimers();
  paceStartsAfresh();
});
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(1_000);
  vi.useRealTimers();
});
const press = (kind = 'pointerdown', init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent(kind, init));
function price() {
  let newest = 0;
  const painted: number[] = [],
    paced = pacedPaint(() => painted.push(newest));
  return {
    painted,
    comes: (at: number) => {
      newest = at;
      paced.ask();
    },
  };
}

it('paints a price at once while nobody presses', () => {
  const { painted, comes } = price();
  comes(1);
  expect(painted).toEqual([1]);
});

// Catches: a press that waits for the work of a price that landed in it, and a price lost because of that press.
it('paints the newest price right after the press it landed in', async () => {
  const { painted, comes } = price();
  press();
  comes(1);
  comes(2);
  expect(painted).toEqual([]);
  await vi.advanceTimersByTimeAsync(PRESS_FIRST_MS - 20);
  expect(painted).toEqual([2]);
  comes(3);
  await vi.advanceTimersByTimeAsync(PAINT_GAP_MS + 20);
  expect(painted).toEqual([2, 3]);
});

// Catches: prices that stand still under somebody who types without a rest.
it('never holds a price longer than that, however many presses follow', async () => {
  const { painted, comes } = price();
  press();
  comes(1);
  const from = performance.now();
  while (!painted.length && performance.now() - from < 1_000) {
    press('keydown', { key: 'b' });
    await vi.advanceTimersByTimeAsync(20);
  }
  expect(painted).toEqual([1]);
  // one more step of the loop and the frame it is drawn in
  expect(performance.now() - from).toBeLessThanOrEqual(PRESS_FIRST_MS + 40);
});

it('lets prices run on under a key that is held down', () => {
  const { painted, comes } = price();
  press('keydown', { key: 'ArrowDown', repeat: true });
  comes(1);
  expect(painted).toEqual([1]);
});
