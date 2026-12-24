// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../features/session';
import { Shell } from './Shell';
import { useToast } from '@intafaced/ui/lit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const never = () => new Promise(() => undefined);
const api = { query: never, mutate: never, call: never, rest: never, canWrite: () => false };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const as = (
  userId: string | null,
  children: React.ReactNode,
  { subAccountId, ...more }: { subAccountId?: string; logout?: unknown } = {},
) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ session: userId ? { userId, subAccountId } : null, userId, api, ...(more as object) }}>
        {children}
      </TestSessionProvider>,
    ),
  );

// Catches: a page frame made anew the moment somebody signs in. The sign-in page then loses its step to the next page, and stays.
it('keeps the sign-in page while somebody signs in, so it can go on to the next one', { timeout: 60_000 }, async () => {
  const [{ App }] = await Promise.all([import('./App'), import('../features/public/PublicRoutes')]);
  history.replaceState(null, '', '/login?redirect=%2Fverification');
  await as(null, <App />);
  const field = await vi.waitFor(() => host.querySelector('input[name=password]') ?? Promise.reject(new Error('no sign-in page yet')));
  await as(A, <App />);
  expect(field.isConnected || location.pathname !== '/login').toBe(true);
});

// Catches: a message that waits to be closed, such as a stop that fired, still standing there for the next person on this browser.
it('takes the messages of one person away before the next one signs in', async () => {
  let say: ReturnType<typeof useToast> | null = null;
  function Page() {
    say = useToast();
    return <p>page</p>;
  }
  const page = (
    <Shell path="/help">
      <Page />
    </Shell>
  );
  await as(A, page);
  await act(async () => void say?.add({ title: 'TEST stop fired', timeout: 0 }));
  expect(document.body.textContent).toContain('TEST stop fired');
  await as(null, page);
  await as(B, page);
  expect(document.body.textContent).not.toContain('TEST stop fired');
});

// Catches: what was read or typed on the main account still standing there as the sub-account's own, or the other way round.
it('makes the page anew when a person switches to a sub-account and back', async () => {
  const page = (
    <Shell path="/help">
      <input name="draft" />
    </Shell>
  );
  const draft = () => host.querySelector<HTMLInputElement>('input[name=draft]');
  await as(A, page);
  for (const subAccountId of [B, undefined]) {
    const before = draft();
    before!.value = 'typed here';
    await as(A, page, { subAccountId });
    expect(before!.isConnected).toBe(false);
    expect(draft()!.value).toBe('');
  }
});

// Catches: a sign-out the server never confirmed that looks finished, while a reload signs the person back in.
it('still says that a sign-out was not confirmed after the page was made anew', { timeout: 30_000 }, async () => {
  const page = (
    <Shell path="/help">
      <p>page</p>
    </Shell>
  );
  let answer: (result: unknown) => void = () => undefined;
  const logout = () => new Promise((resolve) => (answer = resolve));
  const press = async (name: string) => {
    const button = await vi.waitFor(() => {
      const found = [...host.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name);
      return found ?? Promise.reject(new Error(`no button ${name}`));
    }, 10_000);
    await act(async () => button.click());
  };
  await as(A, page, { logout });
  await press('Account menu');
  await press('Sign out');
  await as(null, page);
  await act(async () => answer({ ok: false, reason: 'unreachable', message: 'TEST' }));
  expect(host.textContent).toContain('Not signed out yet');
});
