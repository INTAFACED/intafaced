// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../../features/session';
import { barSlot } from '../../../shared/bar-slots';
import { DeskBar } from './DeskBar';

const api = { query: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("draws the logo menu and the account in a room's own bar while there is one, and nothing without one", () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const room = (own: boolean) =>
    act(() =>
      root.render(
        <TestSessionProvider value={{ session: null, restoring: false, api }}>
          <DeskBar path="/trade/perps" onSignOut={() => undefined} />
          {own ? (
            <header data-testid="room-bar">
              <span ref={barSlot.links} />
              <span ref={barSlot.notices} />
              <span ref={barSlot.account} />
            </header>
          ) : null}
        </TestSessionProvider>,
      ),
    );
  const own = () => host.querySelector('[data-testid="room-bar"]')!;
  room(false);
  expect(host.innerHTML, 'with no bar of its own, the app draws the bar (Shell.tsx), not the desk').toBe('');
  room(true);
  const [toHome, toMarkets, signIn, signUp] = own().querySelectorAll('a.ds-link');
  expect([toHome, toMarkets].map((a) => [a?.textContent, a?.getAttribute('href')])).toEqual([
    ['Home', '/home'],
    ['Markets', '/trade'],
  ]);
  expect(signIn?.textContent, "the app's sign-in words (#15597)").toBe('Sign in');
  expect(signUp?.getAttribute('href')).toBe('/register');
  expect(signUp?.textContent).toBe('Sign up');
  act(() => own().querySelector<HTMLButtonElement>('button[aria-label="Main navigation"]')!.click());
  expect(own().querySelector('button[aria-label="Main navigation"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(
    [...own().querySelectorAll('nav[aria-label="Main navigation"] a')].map((a) => a.getAttribute('href')),
    "a visitor's logo menu",
  ).toEqual(['/home', '/trade', '/help']);
  room(false);
  expect(host.innerHTML).toBe('');
  act(() => root.unmount());
  host.remove();
});

// Catches: /trade top bar regressing to "Log in", a Sparkle icon, a solid silhouette avatar, or a dead sun theme toggle; DeskBar portals into the desk's slots outside Shell's standard chrome.
it('renders Bell, initials avatar, and Sign in on /trade without Sparkle or theme toggle (project-state decision PR #4930, project-state decision PR #4936)', async () => {
  await import('../../../features/notifications/screen/BellPopover');
  vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00Z') });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    const signedInApi = {
      query: () => new Promise(() => undefined),
      call: async () => ({ ok: true as const, data: { userId: 'u-1', handle: 'trader' } }),
    };
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: signedInApi }}>
          <DeskBar path="/trade/futures" onSignOut={() => undefined} />
          <header data-testid="room-bar">
            <span ref={barSlot.links} />
            <span ref={barSlot.notices} />
            <span ref={barSlot.account} />
          </header>
        </TestSessionProvider>,
      ),
    );
    await act(async () => undefined);
    const bar = host.querySelector('[data-testid="room-bar"]')!;
    expect(bar.querySelector('[data-testid="tb-bell"] svg.lucide-bell')?.tagName.toLowerCase()).toBe('svg');
    expect(bar.querySelector('svg.lucide-sparkles, svg.lucide-sun')).toBeNull();
    expect(bar.querySelector('button.ds-avatar')?.textContent).toBe('TR');
    expect(bar.querySelector('.ds-account > .ds-icon-button')).toBeNull();
    act(() => bar.querySelector<HTMLButtonElement>('button[aria-label="Main navigation"]')!.click());
    expect([...bar.querySelectorAll('nav a')].map((a) => a.getAttribute('href'))).toEqual([
      '/home',
      '/trade',
      '/money',
      '/uc/account',
      '/help',
    ]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
