// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { whenStuck } from './late';

const files: { name: string; startTime: number; duration: number }[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  files.length = 0;
  vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => files as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Catches: the desk black for good, because one of its files never came and nothing failed.
it('says once that a file hangs, though the prices go on coming', () => {
  const stuck = vi.fn();
  whenStuck(stuck);
  vi.advanceTimersByTime(9_000);
  files.push({ name: 'https://x.test/api/v1/together', startTime: performance.now(), duration: 0 });
  expect(stuck).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(stuck).toHaveBeenCalledOnce();
});

// Catches: a thin line on which the page starts again while its files are still arriving, or after they came.
it('waits while files still come, and is silent once the page stands', () => {
  const stuck = vi.fn();
  const end = whenStuck(stuck);
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(8_000);
    files.push({ name: `https://x.test/assets/${i}.js`, startTime: performance.now() - 5_000, duration: 5_000 });
  }
  expect(stuck).not.toHaveBeenCalled();
  end();
  vi.advanceTimersByTime(60_000);
  expect(stuck).not.toHaveBeenCalled();
});
