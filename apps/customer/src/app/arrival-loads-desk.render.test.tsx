// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const asked: string[] = [];
vi.mock('../features/trade/screen/futures', () => {
  asked.push('desk');
  return { default: () => null };
});
vi.mock('../features/public/PublicRoutes', () => {
  asked.push('public pages');
  return { PublicRoutes: () => null };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: the front door fetches pages it never shows and asks for the desk only after the sign-in check, so on a slow line a new tester finds no way to sign up (#16647); which code a path loads early is typed nowhere.
it('the front door asks for the desk, and for no public page, while the sign-in check still runs', async () => {
  history.replaceState(null, '', '/');
  await import('./desk-early');
  const [{ App }, { TestSessionProvider }] = await Promise.all([import('./App'), import('../features/session')]);
  const never = () => new Promise(() => undefined);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{ restoring: true, api: { query: never, mutate: never, call: never, rest: never, canWrite: () => false } }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
  await vi.waitFor(() => expect(asked).not.toEqual([]));
  await act(async () => vi.dynamicImportSettled());
  expect(asked).toEqual(['desk']);
  act(() => root.unmount());
});
