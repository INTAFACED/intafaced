// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../features/session';
import { App } from './App';
import { Shell } from './Shell';
import { useToast } from '@intafaced/ui/lit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const never = () => new Promise(() => undefined);
const api = { query: never, mutate: never, call: never, rest: never, canWrite: () => false };
let host: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  await import('../features/public/PublicRoutes');
}, 60_000);
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const as = (userId: string | null, children: React.ReactNode, more: object = {}) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ session: userId ? { userId } : null, userId, api, ...more }}>{children}</TestSessionProvider>,
    ),
  );

// Catches: a page frame made anew the moment somebody signs in. The sign-in page then loses its step to the next page, and stays.
it('keeps the sign-in page while somebody signs in, so it can go on to the next one', async () => {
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
