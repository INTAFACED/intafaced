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

// The perp desk brings its own top bar: the app's links and account are drawn in it, and the app's own bar returns with the next room.
it("draws the app's links and account in a room's own bar while there is one", () => {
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
  const bar = () => host.querySelector('[data-testid="tb"]');
  room(false);
  expect(bar()).not.toBeNull();
  room(true);
  expect(bar()).toBeNull();
  expect(own().querySelector('.tb-login')?.textContent).toBe('Log in');
  // Signed out, the room's bar keeps the way to create an account (J-home-ia-07 #4; intafaced#14462).
  expect(own().querySelector('.tb-signup')?.getAttribute('href')).toBe('/register');
  expect(own().querySelector('.tb-signup')?.textContent).toBe('Sign up');
  act(() => own().querySelector<HTMLButtonElement>('button[aria-label="Main navigation"]')!.click());
  expect([...own().querySelectorAll('nav a')].map((a) => a.getAttribute('href'))).toContain('/trade');
  room(false);
  expect(bar()).not.toBeNull();
  act(() => root.unmount());
  host.remove();
});
