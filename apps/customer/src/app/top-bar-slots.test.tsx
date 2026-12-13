// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = { query: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };
  return { ...real, useSession: () => ({ session: null, restoring: false, api }) as never, useApi: () => api as never };
});

import { barSlot } from '../shared/bar-slots';
import { TopBar } from './TopBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("draws the logo menu and the account in a room's own bar while there is one, and nothing without one", () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const room = (own: boolean) =>
    act(() =>
      root.render(
        <>
          <TopBar door="Trade" path="/trade/perps" onSignOut={() => undefined} />
          {own ? (
            <header data-testid="room-bar">
              <span ref={barSlot.links} />
              <span ref={barSlot.notices} />
              <span ref={barSlot.account} />
            </header>
          ) : null}
        </>,
      ),
    );
  const own = () => host.querySelector('[data-testid="room-bar"]')!;
  room(false);
  expect(host.innerHTML, 'with no bar of its own, the app system draws the bar (Shell.tsx), not TopBar').toBe('');
  room(true);
  const [signIn, signUp] = own().querySelectorAll('a.app-topbar__link');
  expect(signIn?.textContent, "the app's sign-in words (#15597)").toBe('Sign in');
  expect(signUp?.getAttribute('href')).toBe('/register');
  expect(signUp?.textContent).toBe('Sign up');
  act(() => own().querySelector<HTMLButtonElement>('button[aria-label="Main navigation"]')!.click());
  expect(own().querySelector('button[aria-label="Main navigation"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(
    [...own().querySelectorAll('nav a')].map((a) => a.getAttribute('href')),
    "a visitor's logo menu",
  ).toEqual(['/help']);
  room(false);
  expect(host.innerHTML).toBe('');
  act(() => root.unmount());
  host.remove();
});
