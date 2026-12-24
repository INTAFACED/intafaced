// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionState } from '../features/session/session-restore';
import { couldNotOpen, FRONT_MEMORY, frontKeeper } from './front';

const reload = vi.fn();
const USER = '11111111-1111-4111-8111-111111111111';
const signedIn = (front?: 'next') => ({ accessToken: 'TEST', expiresAt: '2099-01-01T00:00:00.000Z', userId: USER, front });
const ASKING: SessionState = { session: null, restoring: true, restoreFailed: false, notice: null };
const MISSED: SessionState = { ...ASKING, restoring: false, restoreFailed: true };
const OUT: SessionState = { ...ASKING, restoring: false };
const isIn = (front?: 'next'): SessionState => ({ ...OUT, session: signedIn(front) });
let stop = () => undefined as void;

/** Today's page in a browser that goes through these states; `press` is somebody who begins something there. */
function page(path: string, states: (SessionState | 'press')[]) {
  vi.stubGlobal('location', { pathname: path, search: '', hash: '', reload });
  let state = states[0] as SessionState;
  let tell = () => undefined as void;
  const keeper = frontKeeper({ getState: () => state, subscribe: (listener) => ((tell = listener), () => undefined) });
  keeper.start();
  stop = () => keeper.stop();
  for (const next of states.slice(1)) {
    if (next === 'press') window.dispatchEvent(new Event('pointerdown'));
    else {
      state = next;
      tell();
    }
  }
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  reload.mockClear();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

// Catches: a signed-in person who has the new front standing in today's app until they load the page once more (Nino, 24 December),
// and the opposite: the page taken away from somebody who is in the middle of something there.
it.each([
  ['a sign-in this page finds again', '/home', [ASKING, isIn('next')], true],
  ['one it found before anybody listened', '/home', [isIn('next')], true],
  ['one that comes back after an outage nobody used', '/trade/futures', [ASKING, MISSED, isIn('next')], true],
  ['one that comes back while somebody is busy', '/trade/futures', [ASKING, MISSED, 'press' as const, isIn('next')], false],
  ['a sign-in by hand, which leads on by itself', '/trade/futures', [ASKING, OUT, isIn('next')], false],
  ['a sign-in that is only renewed', '/home', [ASKING, isIn(), isIn('next')], false],
  ['a page that only today’s app can carry out', '/support/guest/verify', [ASKING, isIn('next')], false],
  ['an address that only today’s app had', '/verification', [ASKING, isIn('next')], true],
  ['an account that is not on the list', '/home', [ASKING, isIn()], false],
])('%s', (_what, path, states, opens) => {
  page(path, states);
  expect(reload).toHaveBeenCalledTimes(opens ? 1 : 0);
  const last = states.at(-1) as SessionState;
  expect(localStorage.getItem(FRONT_MEMORY)).toBe(last.session?.front ?? null);
});

// Catches: a new front whose files don't come and an old one that opens it by itself, loading the page for ever.
it('does not open the new front again in the minute after it could not open', () => {
  couldNotOpen();
  page('/home', [ASKING, isIn('next')]);
  expect(reload).not.toHaveBeenCalled();
});
