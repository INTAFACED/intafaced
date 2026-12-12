// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ signedIn: true }));
vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    rest: () => new Promise(() => undefined),
    canWrite: () => false,
  };
  const value = () => ({
    session: state.signedIn ? { userId: '11111111-1111-4111-8111-111111111111' } : null,
    userId: state.signedIn ? '11111111-1111-4111-8111-111111111111' : null,
    api,
    restoring: false,
    restoreFailed: false,
    retryRestore: () => undefined,
    commit: () => undefined,
    clear: () => undefined,
    logout: async () => ({ ok: true, data: { ok: true } }),
    retryLogout: async () => ({ ok: true, data: { ok: true } }),
    notice: null,
    subAccountWaiting: false,
    mode: 'Personal',
    profiles: { list: [], business: null, select: () => undefined },
    enterSubAccount: async () => ({ ok: false }),
    leaveSubAccount: async () => ({ ok: false }),
  });
  return { ...real, useSession: () => value() as never, useApi: () => api as never };
});

import { App } from './App';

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

async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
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

  it('keeps the website frame on a sign-in step', async () => {
    await open('/login');
    expect(host.querySelector('.public-header')).not.toBeNull();
    expect(host.querySelector('.if-app')).toBeNull();
  });

  it("gives a signed-out visitor the app's bar with Sign in, Sign up and Open the desk in place of the tabs, and no website header", async () => {
    state.signedIn = false;
    await open('/help');
    expect(host.querySelector('.public-header')).toBeNull();
    const bar = host.querySelector('[data-system="app"] .app-topbar-l')!;
    expect(bar.querySelector('nav'), 'no tabs for a visitor').toBeNull();
    expect([...bar.querySelectorAll('a')].map((a) => [a.getAttribute('aria-label') ?? a.textContent, a.getAttribute('href')])).toEqual([
      ['INTAFACED', '/trade/futures'],
      ['Sign in', '/login?redirect=%2Fhelp'],
      ['Sign up', '/register'],
      ['Open the desk', '/trade/futures'],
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
