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

/** What comes back while the test's clock runs on: for the 30 seconds a test has (`TEST_BUDGET`), and then no further, so that the test ends at its limit. */
export async function inTime<T>(answer: Promise<T>): Promise<T> {
  let over = false;
  const end = (): void => void (over = true);
  answer.then(end, end);
  for (let gone = 0; !over && gone < 30_000; gone += STEP_MS) await vi.advanceTimersByTimeAsync(STEP_MS);
  return answer;
}
