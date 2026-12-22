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

// Catches: a desk that draws every message of a fast market, or one that stops on an older price than the last it was sent; both draw valid figures, so no type or schema sees it.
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

// Catches: a busy book that takes every frame, so the tape and the candles beside it stand still; each read alone still passes its own tests.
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

// Catches: prices that stop on a window that is covered or on another screen, where a browser calls itself visible and sends no frames; the test browsers always send them.
it('keeps painting when the page counts as seen but its frames stop coming', () => {
  const framesOnTime = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  const run = vi.fn();
  const pace = pacedPaint(run);
  pace.ask();
  pace.ask();
  vi.advanceTimersByTime(PAINT_GAP_MS + UNSEEN_PAINT_GAP_MS);
  expect(run).toHaveBeenCalledTimes(2);
  globalThis.requestAnimationFrame = framesOnTime;
});

// Catches: a hidden desk that works as hard as a shown one, or one that shows an old price when the trader comes back to it; no other test hides the page while prices stream.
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
