// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../features/session';
import { App } from './App';

const state = { signedIn: true };
const api = {
  query: () => new Promise(() => undefined),
  mutate: () => new Promise(() => undefined),
  call: () => new Promise(() => undefined),
  rest: () => new Promise(() => undefined),
  canWrite: () => false,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await import('../features/public/PublicRoutes');
}, 60_000);

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  state.signedIn = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(path: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          session: state.signedIn ? { userId: '11111111-1111-4111-8111-111111111111' } : null,
          userId: state.signedIn ? '11111111-1111-4111-8111-111111111111' : null,
          api,
        }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
}

async function open(path: string) {
  await show(path);
  await act(async () => {
    await vi.waitFor(() => expect(host.querySelector('.public-shell')).not.toBeNull());
  });
}

const INFORMATION = [
  '/help',
  '/help/mule-policy',
  '/help/official-channels',
  '/status',
  '/notice',
  '/about-us',
  '/invite',
  '/partner',
  '/helpdetail',
  '/developers/quant',
  '/app',
  '/fees',
  '/rulebook',
  '/lab',
];

describe("the public reading screens open in the app's frame (#10314; blueprint, The spine)", () => {
  for (const path of INFORMATION) {
    it(`${path} opens inside the app frame, with one main and no website header`, async () => {
      await open(path);
      expect(host.querySelector('.if-app [data-system="app"] nav[aria-label="Main navigation"]')).not.toBeNull();
      expect(host.querySelector('.public-header')).toBeNull();
      expect(host.textContent).not.toContain('Open your account');
      expect(host.querySelectorAll('main')).toHaveLength(1);
    });
  }

  for (const path of INFORMATION) {
    it(`${path} renders in the app's main with no older wrapper (#13990)`, async () => {
      await open(path);
      const main = host.querySelector('main');
      expect(main?.querySelector('.public-shell')).not.toBeNull();
      expect(main?.querySelector('.legacy-room, .if-business')).toBeNull();
    });
  }

  it("opens a sign-in step on desktop in the app's one frame, with the public doors in its bar (project-state decision PR #5070)", async () => {
    state.signedIn = false;
    history.replaceState(null, '', '/login');
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, api }}>
          <App />
        </TestSessionProvider>,
      ),
    );
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('[data-testid="auth-form"]')).not.toBeNull());
    });
    expect(host.querySelector('.public-header')).toBeNull();
    const doors = host.querySelector('.if-app [data-system="app"] .app-topbar-l nav[aria-label="Public navigation"]');
    expect([...(doors?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toContain('/trade');
    expect(host.querySelectorAll('main')).toHaveLength(1);
  });

  // Catches: Home answering a stranger with only "Sign in to continue", as it did until 23 Dec
  it('opens Home for a signed-out visitor, with the ways to Markets, Buy, Convert, the desk, Learn and Help', async () => {
    state.signedIn = false;
    await show('/home');
    // Home is loaded on its own, and React draws what arrives only between two act() calls
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(host.querySelector('main a[href="/learn"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(host.textContent).not.toContain('Sign in to continue');
    const hrefs = [...host.querySelectorAll('main a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/trade',
        '/trade/buy',
        '/trade/convert',
        '/trade/futures',
        '/learn',
        '/help',
        '/login?redirect=%2Ftrade%2Ffutures',
      ]),
    );
  });

  // Catches: a coin's page answering a stranger with only "Sign in to continue" (#16700), or an account page opening with it
  it("opens a coin's page for a signed-out visitor, and still asks for a sign-in on Money", async () => {
    state.signedIn = false;
    await show('/coin/BTC');
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(host.querySelector('main')?.textContent).toContain('BTC');
      },
      { timeout: 10_000 },
    );
    expect(host.textContent).not.toContain('sign in first');
    await show('/money');
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(host.textContent).toContain('sign in first');
      },
      { timeout: 10_000 },
    );
  });

  it("gives a signed-out visitor the app's bar with Sign in, Sign up and Pro Desk in place of the tabs, and no website header", async () => {
    state.signedIn = false;
    await open('/help');
    expect(host.querySelector('.public-header')).toBeNull();
    const bar = host.querySelector('[data-system="app"] .app-topbar-l')!;
    expect(bar.querySelector('nav[aria-label="Main navigation"]'), 'no tabs for a visitor').toBeNull();
    const doors = bar.querySelector('nav[aria-label="Public navigation"]');
    expect([...(doors?.querySelectorAll('a') ?? [])].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Home', '/home'],
      ['Markets', '/trade'],
      ['Fees', '/fees'],
      ['Help', '/help'],
    ]);
    expect(
      [...bar.querySelectorAll(':scope > a, :scope > .app-key')].map((a) => [
        a.getAttribute('aria-label') ?? a.textContent,
        a.getAttribute('href'),
      ]),
    ).toEqual([
      ['Go to Home', '/home'],
      ['Pro Desk ↗', '/trade/futures'],
      ['Sign in', '/login?redirect=%2Fhelp'],
      ['Sign up', '/register'],
    ]);
    expect(host.querySelector('.app-tabbar'), 'no tab bar for a visitor').toBeNull();
    expect(host.querySelectorAll('main')).toHaveLength(1);
  });
});

describe('the public Security page', () => {
  it('opens /security as its own room for a signed-out visitor, not as an unpublished address', async () => {
    state.signedIn = false;
    await open('/security');
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('[data-room="security"]')).not.toBeNull());
    });
    expect(host.textContent).toContain('Security');
    expect(host.textContent).not.toContain('Page unavailable');
    expect(host.querySelectorAll('main')).toHaveLength(1);
  });
});
