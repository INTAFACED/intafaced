// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inTime, soon } from '../shared/test-clock.testkit';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const opened = vi.fn();
const waits = vi.fn();
const waited = vi.fn();
const standBy = (askNow: () => void) => (waits(askNow), waited);
const APP = (): object => ({ open: opened, standBy, comeAlong: () => undefined });
vi.mock('../next/boot', () => APP());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const signedIn = (more: object = {}) => ({
  accessToken: 'a',
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
  userId: USER,
  ...more,
});
const session = () => json({ result: { data: signedIn() } });
const refused = () => json({ error: { message: 'no', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }, 401);
const reload = vi.fn();
const at = (pathname: string, search = '') => vi.stubGlobal('location', { pathname, search, reload });
/** What is waited for is there within a few milliseconds: look again sooner than every 50. */
const QUICK = { interval: 5 };
let calls: string[] = [];
function server(refresh: () => Response | Promise<Response>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input instanceof Request ? input.url : input);
      calls.push(path.replace(/^.*\//, ''));
      return path.includes('logout') ? json({ result: { data: { ok: true } } }) : refresh();
    }),
  );
}
const openTheApp = async () => (await import('./next-door')).openTheApp();
/** Where the app asks again after a pause: its files come first, as they do, and from there the test's clock runs. */
const openTheAppOnTheClock = async () => {
  vi.useFakeTimers();
  const done = openTheApp();
  await vi.dynamicImportSettled();
  return { done };
};
const sessionOf = async () => (await import('../features/session/page-session')).pageSession;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  at('/trade/futures');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

// Catches: a browser that still remembers which app it had, or somebody whose account was on no list, getting anything but the app; and
// a page that asks the server which app somebody gets, a question that nobody answers any more.
it.each([
  ['a visitor', '/', refused],
  ['a visitor at the desk', '/trade/futures', refused],
  ['a visitor at the sign-in page', '/login', refused],
  ['a visitor with the link of a mail', '/confirm-email', refused],
  ['a signed-in person', '/home', session],
  ['a signed-in person with a link from Support', '/support/guest/verify', session],
])('opens the app for %s, whatever this browser remembers', async (_who, path, answer) => {
  for (const was of ['next', null]) {
    vi.resetModules();
    if (was) localStorage.setItem('intafaced.front.v1', was);
    sessionStorage.setItem('intafaced.front.could-not-open', String(Date.now()));
    at(path);
    server(answer);
    await openTheApp();
    expect(calls).toEqual(['auth.refresh']);
    localStorage.clear();
  }
  expect(opened).toHaveBeenCalledTimes(2);
  expect(reload).not.toHaveBeenCalled();
});

// Catches: a page that stands empty until the sign-in has answered, and only then begins to fetch the screens; or one drawn before it.
it('fetches the files while the server is still asked, and opens nothing before it has answered', async () => {
  const fetched = vi.fn();
  vi.doMock('../next/boot', () => (fetched(), APP()));
  let answer: (one: Response) => void = () => undefined;
  server(() => new Promise<Response>((done) => (answer = done)));
  const done = openTheApp();
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce(), QUICK);
  expect(opened).not.toHaveBeenCalled();
  answer(session());
  await done;
  expect(opened).toHaveBeenCalledOnce();
});

// Catches: a desk after the film that begins to draw itself only once the server has said who this is: a whole way there and back that they look at, and in a
// page that Chrome opened out of sight no answer at all. And a person's own desk drawn as a stranger's first.
it.each<[string, { film?: boolean; hidden?: boolean; kept?: string }, () => Response, boolean]>([
  ['a visitor', {}, refused, true],
  ['a visitor who arranged a desk here', { kept: 'intafaced.next.visitor.desk:boxes' }, refused, true],
  ['somebody whose sign-in only the server still knows', {}, session, true],
  ['somebody who was signed in here', { kept: `intafaced.next.${USER}:0x1:practice:own.desk:boxes` }, session, false],
  ['a visitor in a browser that opens nothing ahead', { hidden: false }, refused, true],
  ['somebody whose sign-in only the server still knows, in such a browser', { hidden: false }, session, true],
  [
    'somebody who was signed in here, in such a browser',
    { hidden: false, kept: `intafaced.next.${USER}:0x1:practice:own.desk:boxes` },
    session,
    false,
  ],
  ['an address that doesn’t come from the film', { film: false }, refused, false],
  ['a page that somebody opens themselves', { film: false, hidden: false }, refused, false],
])('draws the desk after the film for %s: %o', async (_who, { film = true, hidden = true, kept }, says, ahead) => {
  let answer: (one: Response) => void = () => undefined;
  server(() => new Promise<Response>((done) => (answer = done)));
  if (kept) localStorage.setItem(kept, '{}');
  at('/trade/futures', film ? '?from=film&place=charts&exit=target&layout=2' : '');
  Object.assign(document, { prerendering: hidden });
  const done = openTheApp();
  await vi.waitFor(() => expect(calls).toEqual(['auth.refresh']), QUICK);
  await vi.dynamicImportSettled();
  expect(opened.mock.calls).toEqual(ahead ? [[true]] : []);
  answer(says());
  await done;
  Reflect.deleteProperty(document, 'prerendering');
  expect(opened).toHaveBeenCalledOnce();
  expect(calls).toEqual(['auth.refresh']);
  expect(reload).not.toHaveBeenCalled();
  expect((await sessionOf()).getState().session?.userId).toBe(says === session ? USER : undefined);
});

// Catches: a desk that already stands, taken away or drawn twice when nobody can say at once who this is.
it('leaves a desk that stands where it is while nobody answers', async () => {
  let down = true;
  server(() => (down ? json({ error: 'TEST: down' }, 502) : refused()));
  at('/trade/futures', '?from=film&place=charts');
  Object.assign(document, { prerendering: true });
  const { done } = await openTheAppOnTheClock();
  await soon(() => expect(calls.length).toBeGreaterThan(1), 5_000);
  down = false;
  await inTime(done);
  Reflect.deleteProperty(document, 'prerendering');
  expect(opened).toHaveBeenCalledOnce();
  expect(waits).not.toHaveBeenCalled();
});

// Catches: a signed-in phone that opens the app while the beta takes a new version, and stands at the door. Nobody answering is not a no.
it.each([
  ['a signed-in person', session, USER],
  ['somebody whose sign-in is gone', refused, undefined],
])('waits while nobody answers, and then opens for %s', async (_who, answer, who) => {
  let down = true;
  server(() => (down ? json({ error: 'TEST: down' }, 502) : answer()));
  const { done } = await openTheAppOnTheClock();
  await soon(() => expect(waits).toHaveBeenCalledOnce(), 5_000);
  expect(opened).not.toHaveBeenCalled();
  down = false;
  waits.mock.calls[0]![0]();
  await inTime(done);
  expect(waited).toHaveBeenCalledOnce();
  expect(opened).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  expect((await sessionOf()).getState().session?.userId).toBe(who);
});

// Catches: a file that doesn't come, as while the beta takes a new version, that leaves an empty page or loads it for ever.
it('starts again once when it could not open, and then says so', async () => {
  vi.stubGlobal('reportError', vi.fn());
  vi.doMock('../next/boot', () => ({
    ...APP(),
    open: () => {
      throw new Error('TEST: its file is gone');
    },
  }));
  server(session);
  await openTheApp();
  expect(reload).toHaveBeenCalledOnce();
  expect(document.getElementById('stopped')).toBeNull();
  await openTheApp();
  expect(reload).toHaveBeenCalledOnce();
  expect(document.querySelector('[role=alert]')?.textContent).toContain('This page stopped');
  document.body.replaceChildren();
  vi.doMock('../next/boot', APP);
});

// Catches: a page that was read for one person and stays there for the next one who signs in in this browser.
it('begins anew for another person, and for nobody else', async () => {
  server(session);
  await openTheApp();
  const mine = await sessionOf();
  mine.commit(signedIn({ accessToken: 'b' }) as never);
  await mine.logout();
  mine.commit(signedIn({ accessToken: 'c' }) as never);
  expect(reload).not.toHaveBeenCalled();
  await mine.logout();
  // At the door the step they are in leads them on, to a page that is loaded anew (`goOn` in next/front.tsx).
  at('/login');
  mine.commit(signedIn({ userId: OTHER }) as never);
  expect(reload).not.toHaveBeenCalled();
  expect((await import('../features/session/page-session')).changedHands()).toBe(true);
  at('/home');
  mine.commit(signedIn({ userId: OTHER, accessToken: 'd' }) as never);
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: a tab that stood in a sub-account of the app before this one, and now shows that account's money as if it were the person's own.
it('opens the person’s own account in a tab that stood in a sub-account', async () => {
  sessionStorage.setItem('ifc-subaccount', JSON.stringify({ userId: USER, subAccountId: OTHER }));
  server(session);
  await openTheApp();
  expect(calls).toEqual(['auth.refresh']);
  const now = (await sessionOf()).getState().session;
  expect([now?.userId, now?.subAccountId]).toEqual([USER, undefined]);
});

// Catches: a denied storage getter crashing startup, or leaving a working desk behind a warning.
it.each(['localStorage', 'sessionStorage'] as const)('waits for %s before opening the desk, even from the film', async (name) => {
  at('/trade/futures', '?from=film');
  server(refused);
  const descriptor = Object.getOwnPropertyDescriptor(window, name);
  const ends = vi.fn();
  window.__ifcKeys = { asked: true, line: null, ends };
  Object.defineProperty(window, name, {
    configurable: true,
    get() {
      throw new DOMException('TEST: site data blocked', 'SecurityError');
    },
  });
  try {
    await import('../main');
    await vi.dynamicImportSettled();
    expect(opened).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    expect(ends).toHaveBeenCalledOnce();
    expect(document.querySelector('[role=alert]')?.textContent).toContain('Allow this site to save data');
    expect(document.querySelectorAll('button, input, form')).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe('Try again');
  } finally {
    if (descriptor) Object.defineProperty(window, name, descriptor);
    else Reflect.deleteProperty(window, name);
    delete window.__ifcKeys;
  }
  document.querySelector('button')!.click();
  expect(reload).toHaveBeenCalledOnce();
  document.body.replaceChildren();
  vi.resetModules();
  await import('../main');
  await vi.dynamicImportSettled();
  expect(opened).toHaveBeenCalledOnce();
  expect(calls).toEqual(['auth.refresh']);
});
