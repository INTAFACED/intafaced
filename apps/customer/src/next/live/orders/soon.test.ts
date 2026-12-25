import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { soon } from './soon';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const none = { ok: false, reason: 'unreachable', message: 'TEST no answer' } as const;
/** Answers each question with the next of these, after so many ms. */
function service(...says: [number, ApiResult<string>][]) {
  const asked = vi.fn(() => {
    const [ms, answer] = says[Math.min(asked.mock.calls.length, says.length) - 1]!;
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the clock is a fake one: this is how long the service takes
    return new Promise<ApiResult<string>>((yes) => setTimeout(() => yes(answer), ms));
  });
  return asked;
}
async function heard(ask: () => Promise<ApiResult<string>>, afterMs: number) {
  let said: unknown = 'nothing yet';
  void soon(ask).then((answer) => (said = answer));
  await vi.advanceTimersByTimeAsync(afterMs);
  return said;
}

// Catches: a review that takes fifteen seconds and then lacks a figure, because one of its questions hung while a new version of the service started.
it('asks a second time beside a question that hangs, and takes the answer that comes first', async () => {
  const ask = service([15_000, none], [200, { ok: true, data: 'second' }]);
  expect(await heard(ask, 2_800)).toEqual({ ok: true, data: 'second' });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(ask).toHaveBeenCalledTimes(2);
});
it('waits for the first one too, and asks no third time', async () => {
  const ask = service([4_000, { ok: true, data: 'first' }], [9_000, none]);
  expect(await heard(ask, 4_100)).toEqual({ ok: true, data: 'first' });
  const never = service([100, none]);
  expect(await heard(never, 5_000)).toEqual(none);
  expect(never).toHaveBeenCalledTimes(2);
});
it('asks once more when nothing answered, and never after a refusal', async () => {
  expect(await heard(service([100, none], [100, { ok: true, data: 'second' }]), 700)).toEqual({ ok: true, data: 'second' });
  const no = { ok: false, reason: 'forbidden', message: 'TEST no' } as const;
  const refuses = service([100, no]);
  expect(await heard(refuses, 20_000)).toEqual(no);
  expect(refuses).toHaveBeenCalledTimes(1);
  const quick = service([100, { ok: true, data: 'first' }]);
  expect(await heard(quick, 20_000)).toEqual({ ok: true, data: 'first' });
  expect(quick).toHaveBeenCalledTimes(1);
});
