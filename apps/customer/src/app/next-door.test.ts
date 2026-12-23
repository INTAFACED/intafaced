// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRONT_MEMORY } from './front';

const USER = '11111111-1111-4111-8111-111111111111';
const opened = vi.fn();
const closed = vi.fn();
vi.mock('../next/boot', () => ({ open: () => (opened(), closed) }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const session = (more: object) =>
  json({ result: { data: { accessToken: 'a', expiresAt: new Date(Date.now() + 900_000).toISOString(), userId: USER, ...more } } });
const reload = vi.fn();
let calls: string[] = [];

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
  vi.stubGlobal('location', { ...location, reload });
});
afterEach(() => vi.unstubAllGlobals());

const refused = () => json({ error: { message: 'no', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }, 401);

// Catches: the new front opening on what the browser says (its memory is set in every case here), or without a sign-in.
it.each([
  ['an account that is not on the list', () => session({})],
  ['nobody signed in', refused],
])('opens nothing for %s, and goes back to the old front', async (_who, answer) => {
  server(answer);
  await (await import('./next-door')).askForNext();
  expect(opened).not.toHaveBeenCalled();
  expect(localStorage.getItem(FRONT_MEMORY)).toBeNull();
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: a sign-out that the page's own reload cuts off, so that the person is still signed in afterwards.
it('opens for an account on the list, and after a sign-out leaves only when the server has heard of it', async () => {
  server(() => session({ front: 'next' }));
  await (await import('./next-door')).askForNext();
  expect(opened).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  reload.mockImplementation(() => void calls.push('reload'));
  const { signOut } = await import('../features/session/page-session');
  const done = signOut();
  expect(closed).toHaveBeenCalledOnce();
  await done;
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(calls).toEqual(['refresh', 'logout', 'reload']);
  expect(localStorage.getItem(FRONT_MEMORY)).toBeNull();
});

// Catches: a visitor kept out where our server lets visitors in, or an account that is not on the list let in as one.
it('opens for somebody without an account only where our server says visitors may see it', async () => {
  server(refused, 'next');
  await (await import('./next-door')).askForNext();
  expect(opened).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
});
it('sends an account that is not on the list back, whatever visitors may see', async () => {
  server(() => session({}), 'next');
  await (await import('./next-door')).askForNext();
  expect(opened).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
});
