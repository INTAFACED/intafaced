// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { whenStuck } from './late';

const reload = vi.fn();
let comes: (name: string) => void = () => undefined;
let answer: () => void = () => undefined;
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  vi.stubGlobal('location', { pathname: '/trade/futures', reload });
  vi.stubGlobal('fetch', () => new Promise((good) => (answer = () => good(new Response('')))));
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      constructor(heard: (list: { getEntries(): { name: string }[] }) => void) {
        comes = (name) => heard({ getEntries: () => [{ name }] });
      }
      observe() {}
      disconnect() {
        comes = () => undefined;
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const later = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  answer();
  await vi.advanceTimersByTimeAsync(0);
};

// Catches: the desk black for good, because one of its files never came and nothing failed.
it('starts the page again once when a file hangs, though the prices go on coming, and never in a circle', async () => {
  const step = vi.fn();
  whenStuck(step);
  await later(15_000);
  comes('https://x.test/api/v1/together');
  expect(reload).not.toHaveBeenCalled();
  await later(5_000);
  expect([step.mock.calls.length, reload.mock.calls.length]).toEqual([1, 1]);
  whenStuck(step);
  await later(30_000);
  expect(reload).toHaveBeenCalledOnce();
  expect(document.getElementById('stopped')).toBeNull();
});

// Catches: a thin line on which the page starts again while its files still arrive, or in the moment after the last one came.
it('waits while files still come, and does nothing once the page stands', async () => {
  const end = whenStuck();
  for (let i = 0; i < 6; i++) {
    await later(18_000);
    comes(`https://x.test/assets/${i}.js`);
  }
  expect(reload).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(20_000);
  end();
  answer();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reload).not.toHaveBeenCalled();
});
