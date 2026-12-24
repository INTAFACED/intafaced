// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mindingTheOuterLogin } from './outer-login-over';
import type { RefreshOutcome, SessionRefresher } from './session-restore';

const reload = vi.fn();
const after = (outcome: RefreshOutcome) =>
  mindingTheOuterLogin({
    refresh: async () => outcome,
    idle: async () => undefined,
    noTabRefreshing: async () => undefined,
  } as SessionRefresher).refresh();
const answers = (answer: () => Promise<Partial<Response>>) => vi.stubGlobal('fetch', vi.fn(answer));
const REDIRECT = async () => ({ type: 'opaqueredirect' as const });

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  reload.mockClear();
  vi.stubGlobal('location', { reload });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const settled = () => vi.advanceTimersByTimeAsync(0);

// Catches: a tab that stayed open past the end of the beta's own login saying "Reconnecting" for ever, and the opposite: every restart of
// the beta, or a phone without a line, loading the page over and over.
it.each<[string, RefreshOutcome, () => Promise<Partial<Response>>, number]>([
  ['the login in front has run out', { kind: 'unavailable' }, REDIRECT, 1],
  ['our services are down', { kind: 'unavailable' }, async () => ({ type: 'basic', status: 502 }), 0],
  ['there is no line', { kind: 'unavailable' }, () => Promise.reject(new TypeError('TEST no line')), 0],
  ['the person is signed out', { kind: 'signed_out' }, REDIRECT, 0],
])('when %s', async (_what, outcome, answer, times) => {
  answers(answer);
  expect(await after(outcome)).toBe(outcome);
  await settled();
  expect(reload).toHaveBeenCalledTimes(times);
});

it('does not load the page for ever where the login never lets this browser through', async () => {
  answers(REDIRECT);
  for (let i = 0; i < 3; i += 1) {
    await after({ kind: 'unavailable' });
    await settled();
  }
  expect(reload).toHaveBeenCalledTimes(1);
});
