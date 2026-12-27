import { vi } from 'vitest';

// For a test on `vi.useFakeTimers()`: the app's own pauses pass in no time there, and in the same order.
const STEP_MS = 50;

/** `vi.waitFor` over a pause of the app: as many looks, as far apart on the test's clock, and the same second there before it gives up. */
export async function soon(look: () => void, mostMs = 1_000): Promise<void> {
  for (let gone = 0; ; gone += STEP_MS) {
    try {
      return look();
    } catch (error) {
      if (gone >= mostMs) throw error;
    }
    await vi.advanceTimersByTimeAsync(STEP_MS);
  }
}

/** As long as a test may take (`TEST_BUDGET`). */
const MOST_MS = 30_000;

/**
 * What comes back while the test's clock runs on, for as long as a test may take on either clock; then the test ends at its limit. The clock moves only
 * while the app waits by it: a key that is being made takes real time, and on a busy machine the app's whole patience would be over before it is there.
 */
export async function inTime<T>(answer: Promise<T>): Promise<T> {
  let over = false;
  const end = (): void => void (over = true);
  answer.then(end, end);
  const from = vi.getRealSystemTime();
  for (let gone = 0; !over && gone < MOST_MS && vi.getRealSystemTime() - from < MOST_MS;) {
    const step = vi.getTimerCount() > 0 ? STEP_MS : 0;
    await vi.advanceTimersByTimeAsync(step);
    gone += step;
  }
  return answer;
}
