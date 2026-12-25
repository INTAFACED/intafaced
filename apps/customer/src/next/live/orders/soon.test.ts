import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_SENT, type ApiResult } from '../../../shared/api';
import { soon } from './soon';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const none = { ok: false, reason: 'unreachable', message: 'TEST no answer' } as const;
/** Answers each question with the next of these, after so many ms on the clock of the test. */
function service(...says: [number, ApiResult<string>][]) {
  return vi.fn(async () => {
    const [ms, answer] = says.length > 1 ? says.shift()! : says[0]!;
    return new Promise<ApiResult<string>>((yes) => void answers.push({ at: Date.now() + ms, says: () => yes(answer) }));
  });
}
let answers: { at: number; says: () => void }[] = [];
async function passes(ms: number) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    await vi.advanceTimersByTimeAsync(50);
    for (const one of answers.filter(({ at }) => at <= Date.now())) one.says();
    answers = answers.filter(({ at }) => at > Date.now());
  }
  await vi.advanceTimersByTimeAsync(0);
}
async function heard(ask: () => Promise<ApiResult<string>>, afterMs: number) {
  let said: unknown = 'nothing yet';
  void soon(ask).then((answer) => (said = answer));
  await passes(afterMs);
  return said;
}

// Catches: a review that takes fifteen seconds and then lacks a figure, because one of its questions hung while a new version of the service started.
it('asks a second time beside a question that hangs, and takes the answer that comes first', async () => {
  const ask = service([15_000, none], [200, { ok: true, data: 'second' }]);
  expect(await heard(ask, 2_800)).toEqual({ ok: true, data: 'second' });
  await passes(20_000);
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

// Catches: edge rollout `NOT_SENT` reads not retried, or write-shaped `uncertain` results triggering an unexpected retry wait.
it('retries edge not-sent reads and settles uncertain results immediately', async () => {
  const notSent = { ok: false, reason: 'error', code: NOT_SENT, message: 'TEST not sent' } as const;
  expect(await heard(service([100, notSent], [100, { ok: true, data: 'second' }]), 700)).toEqual({ ok: true, data: 'second' });
  const uncertain = { ok: false, reason: 'uncertain', message: 'TEST cut' } as const;
  const cut = service([100, uncertain]);
  expect(await heard(cut, 200)).toEqual(uncertain);
  expect(cut).toHaveBeenCalledTimes(1);
});
