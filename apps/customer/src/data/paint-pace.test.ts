// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PAINT_GAP_MS, UNSEEN_PAINT_GAP_MS, paceStartsAfresh, pacedPaint } from './paint-pace';

const seeing = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => {
  seeing('visible');
  vi.runOnlyPendingTimers();
  paceStartsAfresh();
  vi.useRealTimers();
});

it('paints the first update at once, then a busy second as ten paints that end on the newest', () => {
  let newest = 0;
  const painted: number[] = [];
  const pace = pacedPaint(() => painted.push(newest));
  for (let i = 1; i <= 40; i += 1) {
    newest = i;
    pace.ask();
    if (i === 1) expect(painted).toEqual([1]);
    vi.advanceTimersByTime(25);
  }
  vi.advanceTimersByTime(PAINT_GAP_MS * 2);
  expect(painted.length).toBeLessThanOrEqual(1_000 / PAINT_GAP_MS + 1);
  expect(painted.at(-1)).toBe(40);
});

it('gives every busy read its turn, one for each frame the screen draws', () => {
  const painted: string[] = [];
  const reads = ['book', 'tape', 'candles'].map((name) => pacedPaint(() => painted.push(name)));
  const frame = 16;
  for (const read of reads) read.ask();
  expect(painted).toEqual(['book']);
  vi.advanceTimersByTime(frame);
  expect(painted).toEqual(['book', 'tape']);
  vi.advanceTimersByTime(frame * 2);
  expect(painted).toEqual(['book', 'tape', 'candles']);
});

it('keeps painting when the page counts as seen but its frames stop coming', () => {
  const still = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);
  const run = vi.fn();
  const pace = pacedPaint(run);
  pace.ask();
  pace.ask();
  vi.advanceTimersByTime(PAINT_GAP_MS + UNSEEN_PAINT_GAP_MS);
  expect(run).toHaveBeenCalledTimes(2);
  still.mockRestore();
});

it('paints once a second while the page is hidden, and at once when it is seen again', () => {
  const pace = pacedPaint(() => (count += 1));
  let count = 0;
  seeing('hidden');
  pace.ask();
  for (let i = 0; i < 40; i += 1) {
    pace.ask();
    vi.advanceTimersByTime(UNSEEN_PAINT_GAP_MS / 40);
  }
  expect(count).toBe(2);
  pace.ask();
  vi.advanceTimersByTime(PAINT_GAP_MS);
  expect(count).toBe(2);
  seeing('visible');
  vi.advanceTimersByTime(20);
  expect(count).toBe(3);
});

it('drops a paint nobody waits for any more', () => {
  const run = vi.fn();
  const pace = pacedPaint(run);
  pace.ask();
  pace.ask();
  pace.drop();
  vi.advanceTimersByTime(PAINT_GAP_MS * 2);
  expect(run).toHaveBeenCalledTimes(1);
});
