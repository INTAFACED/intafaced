// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pastTheDoor } from '../next/places';
import { FOR_EVERYBODY, FRONT_MEMORY, remembersNext } from './front';

const USER = '11111111-1111-4111-8111-111111111111';
const opened = vi.fn();
const closed = vi.fn();
const waits = vi.fn();
const waited = vi.fn();
const standBy = (askNow: () => void) => (waits(askNow), waited);
vi.mock('../next/boot', () => ({ open: () => (opened(), closed), standBy, comeAlong: () => undefined, pastTheDoor }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const session = (more: object) =>
  json({ result: { data: { accessToken: 'a', expiresAt: new Date(Date.now() + 900_000).toISOString(), userId: USER, ...more } } });
const reload = vi.fn();
let calls: string[] = [];
const at = (pathname: string) => vi.stubGlobal('location', { pathname, reload });

function server(refresh: () => Response, visitors: 'next' | null = null) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input instanceof Request ? input.url : input);
      if (path.includes('visitorFront')) return json({ result: { data: { front: visitors } } });
      calls.push(path.includes('logout') ? 'logout' : 'refresh');
      return path.includes('logout') ? json({ result: { data: { ok: true } } }) : refresh();
    }),
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.setItem(FRONT_MEMORY, 'next');
  at('/trade/futures');
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute(FOR_EVERYBODY);
  sessionStorage.clear();
});

const refused = () => json({ error: { message: 'no', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }, 401);

/** `visitorFront` is refused because too many ask, until it is turned off. */
function crowded(): { over(): void } {
  const up = globalThis.fetch;
  let full = true;
  vi.stubGlobal('fetch', async (...asked: Parameters<typeof fetch>) =>
    full && String(asked[0] instanceof Request ? asked[0].url : asked[0]).includes('visitorFront')
      ? json({ error: 'TEST: too many requests' }, 429)
      : up(...asked),
  );
  return { over: () => void (full = false) };
}

// Catches: somebody's account opening in the new front on what the browser says, and a visitor who never had it here getting it.
it.each([
  ['an account that is not on the list', () => session({}), true],
  ['a visitor in a browser that never had it', refused, false],
])('opens nothing for %s, and goes back to the old front', async (_who, answer, had) => {
  if (!had) localStorage.clear();
  server(answer);
  await (await import('./next-door')).askForNext();
  expect(opened).not.toHaveBeenCalled();
  expect(localStorage.getItem(FRONT_MEMORY)).toBeNull();
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: a page that says the new front is for everybody and a server that says no, loading each other for ever.
it('does not ask again by itself right after a no', async () => {
  document.documentElement.setAttribute(FOR_EVERYBODY, '');
  localStorage.clear();
  expect(remembersNext()).toBe(true);
  server(refused);
  await (await import('./next-door')).askForNext();
  expect(reload).toHaveBeenCalledOnce();
  expect(remembersNext()).toBe(false);
});

// Catches: somebody who signs out of the new front, or whose sign-in ended, meeting today's sign-in page the next time.
it('stays after a sign-out, and is there for whoever comes back to this browser', async () => {
  server(() => session({ front: 'next' }));
  await (await import('./next-door')).askForNext();
  await (await import('../features/session/page-session')).signOut();
  expect([opened.mock.calls.length, closed.mock.calls.length, reload.mock.calls.length]).toEqual([1, 0, 0]);
  vi.resetModules();
  server(refused);
  await (await import('./next-door')).askForNext();
  expect(opened).toHaveBeenCalledTimes(2);
  expect(reload).not.toHaveBeenCalled();
  expect(localStorage.getItem(FRONT_MEMORY)).toBe('next');
});

// Catches: somebody who signs in at the new front's door, isn't on the list, and stands at the old sign-in page although they are in.
it.each([
  ['?redirect=/trade?tab=favorites', '/trade?tab=favorites'],
  ['?redirect=https://elsewhere.invalid/', '/home'],
  ['', '/home'],
])('leads on whoever signs in at this door and gets the old front (%s)', async (search, to) => {
  const replace = vi.fn();
  vi.stubGlobal('location', { pathname: '/login', search, origin: 'https://here.invalid', reload, replace });
  server(refused);
  const { askForNext } = await import('./next-door');
  await askForNext();
  expect(opened).toHaveBeenCalledOnce();
  const { pageSession } = await import('../features/session/page-session');
  pageSession.commit({ accessToken: 'a', expiresAt: new Date(Date.now() + 900_000).toISOString(), userId: USER } as never);
  await vi.waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith(to));
  expect(reload).not.toHaveBeenCalled();
  expect(remembersNext()).toBe(false);
});

// Catches: a sign-out that the page's own reload cuts off, so that the person is still signed in afterwards.
it('leaves after a sign-out only when the server has heard of it, where this browser may not keep it', async () => {
  server(() => session({ front: 'next' }));
  await (await import('./next-door')).askForNext();
  localStorage.clear();
  await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
  reload.mockImplementation(() => void calls.push('reload'));
  const { signOut } = await import('../features/session/page-session');
  const done = signOut();
  expect(closed).toHaveBeenCalledOnce();
  await done;
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(calls).toEqual(['refresh', 'logout', 'reload']);
});

// Catches: a sign-out that puts today's app there for a minute, because nobody had said yet what a visitor gets.
it('asks again after a sign-out when nobody has said yet what a visitor gets', async () => {
  document.documentElement.setAttribute(FOR_EVERYBODY, '');
  localStorage.clear();
  server(() => session({ front: 'next' }), 'next');
  crowded();
  await (await import('./next-door')).askForNext();
  expect(opened).toHaveBeenCalledOnce();
  await (await import('../features/session/page-session')).signOut();
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(remembersNext()).toBe(true);
});

// Catches: a page that stands empty until the sign-in has answered, and only then begins to fetch the screens.
it('fetches the files while the server is still asked, and opens nothing before its yes', async () => {
  const fetched = vi.fn();
  vi.doMock('../next/boot', () => (fetched(), { open: () => (opened(), closed), standBy, pastTheDoor }));
  let answer: (one: Response) => void = () => undefined;
  server(() => new Promise<Response>((done) => (answer = done)) as never);
  const done = (await import('./next-door')).askForNext();
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
  expect(opened).not.toHaveBeenCalled();
  answer(session({ front: 'next' }));
  await done;
  expect(opened).toHaveBeenCalledOnce();
});

// Catches: the files run first and keep the page busy, so that the question who this is leaves only after them; and files that wait for another tab.
it.each([
  ['its question has left', true],
  ['another tab has asked for a while', false],
])('runs the files only once %s', async (_when, granted) => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  let grant: () => void = () => undefined;
  const turn = new Promise<void>((go) => (grant = go));
  vi.stubGlobal('navigator', { ...navigator, locks: { request: (_name: string, run: () => unknown) => turn.then(run) } });
  server(() => new Promise<Response>(() => undefined) as never);
  vi.doMock(
    '../next/boot',
    () => (calls.push('files'), { open: () => (opened(), closed), standBy, comeAlong: () => undefined, pastTheDoor }),
  );
  void (await import('./next-door')).askForNext();
  await vi.dynamicImportSettled();
  expect(calls).toEqual([]);
  if (granted) grant();
  else vi.advanceTimersByTime(50);
  await vi.waitFor(() => expect(calls).toEqual(granted ? ['refresh', 'files'] : ['files']));
  vi.useRealTimers();
});

it('sends an account that is not on the list back, whatever visitors may see', async () => {
  server(() => session({}), 'next');
  await (await import('./next-door')).askForNext();
  expect(opened).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: a browser that used the new front and lost its sign-in getting the desk where it asked for a page to sign in with
// (#17252). The new front draws every way in itself, and what a mail's link does; a link from Support still has only today's page.
it.each([
  ['a visitor at the desk', '/trade/futures', refused, true],
  ['a visitor at the sign-in page', '/login', refused, true],
  ['a visitor who makes an account', '/register', refused, true],
  ['a visitor who has lost the password', '/findPwd', refused, true],
  ['a visitor with the link for a new password', '/completePasswordReset', refused, true],
  ['a visitor with the link of another mail', '/confirm-email', refused, true],
  ['a visitor with a link from Support', '/support/guest/verify', refused, false],
  ['a signed-in person at the sign-in page', '/login', () => session({ front: 'next' }), true],
  ['a signed-in person with the link of a mail', '/freeze/confirm', () => session({ front: 'next' }), true],
  ['a signed-in person with a link from Support', '/support/guest/verify', () => session({ front: 'next' }), false],
])('with the new front open to everybody, %s gets the page that works there', async (_who, path, answer, next) => {
  at(path);
  server(answer, 'next');
  await (await import('./next-door')).askForNext();
  expect(opened).toHaveBeenCalledTimes(next ? 1 : 0);
  expect(reload).toHaveBeenCalledTimes(next ? 0 : 1);
  expect(localStorage.getItem(FRONT_MEMORY)).toBe(next ? 'next' : null);
});

// Catches: a signed-in phone that opens the app while the beta takes a new version getting today's sign-in page, and forgetting the
// new front with it. Nobody answering is not a no.
it.each([
  ['a signed-in person', () => session({ front: 'next' }), null, true],
  ['somebody whose sign-in is gone, and visitors may not see it', refused, null, true],
  ['somebody whose sign-in is gone, and visitors may see it', refused, 'next' as const, true],
])('waits while nobody answers, and then opens what is right for %s', async (_who, answer, visitors, next) => {
  let down = true;
  server(answer, visitors);
  const up = globalThis.fetch;
  vi.stubGlobal('fetch', async (...asked: Parameters<typeof fetch>) => (down ? json({ error: 'TEST: down' }, 502) : up(...asked)));
  const done = (await import('./next-door')).askForNext();
  await vi.waitFor(() => expect(waits).toHaveBeenCalledOnce(), 5_000);
  expect(opened).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(localStorage.getItem(FRONT_MEMORY)).toBe('next');
  down = false;
  waits.mock.calls[0]![0]();
  await done;
  expect(waited).toHaveBeenCalledOnce();
  expect(opened).toHaveBeenCalledTimes(next ? 1 : 0);
  expect(reload).toHaveBeenCalledTimes(next ? 0 : 1);
});

// Catches: a visitor who gets today's app because too many people behind the same address asked in that minute.
it('takes "too many requests" for no answer yet, not for a no', async () => {
  localStorage.clear();
  server(refused, 'next');
  const crowd = crowded();
  const done = (await import('./next-door')).askForNext();
  await vi.waitFor(() => expect(waits).toHaveBeenCalledOnce(), 5_000);
  expect(reload).not.toHaveBeenCalled();
  crowd.over();
  waits.mock.calls[0]![0]();
  await done;
  expect(opened).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
});

// Catches: a file that doesn't come once, as while the beta takes a new version, putting today's app there for a minute.
it('starts again with the new front when it could not open', async () => {
  server(() => session({ front: 'next' }));
  const refuse = vi.fn(() => {
    throw new Error('TEST: its file is gone');
  });
  vi.stubGlobal('reportError', vi.fn());
  vi.doMock('../next/boot', () => ({ open: refuse, standBy, comeAlong: () => undefined, pastTheDoor }));
  await (await import('./next-door')).askForNext();
  expect(refuse).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  expect(localStorage.getItem(FRONT_MEMORY)).toBe('next');
  vi.doUnmock('../next/boot');
});
