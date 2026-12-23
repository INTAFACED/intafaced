// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../features/session';
import { App } from './App';

const state = { restoring: true, restoreFailed: false, signedIn: false };
const reads = { count: 0 };
const api = {
  query: () => {
    reads.count += 1;
    return new Promise(() => undefined);
  },
  mutate: () => new Promise(() => undefined),
  call: (record: { kind: string }) => (record.kind === 'query' ? api.query() : api.mutate()),
  rest: () => new Promise(() => undefined),
  canWrite: () => false,
};
const appElement = () => (
  <TestSessionProvider
    value={{
      session: state.signedIn ? { userId: '11111111-1111-4111-8111-111111111111' } : null,
      userId: state.signedIn ? '11111111-1111-4111-8111-111111111111' : null,
      api,
      restoring: state.restoring,
      restoreFailed: state.restoreFailed,
    }}
  >
    <App />
  </TestSessionProvider>
);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await Promise.all([
    import('../features/public/PublicRoutes'),
    import('../features/protocol/ProtocolRoutes'),
    import('./Web3Shell'),
    import('../features/home/screen'),
  ]);
}, 60_000);

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  state.restoring = true;
  state.restoreFailed = false;
  state.signedIn = false;
  reads.count = 0;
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
  await act(async () => root.render(appElement()));
  // Proving nothing happens: give a room the gate let through time to render (its chunk is already loaded) and read.
  // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- proves the room stays unrendered, which no event can signal
  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
}

const BOTH = [
  '/',
  '/help',
  '/fees/my-tier',
  '/dex',
  '/academy',
  '/learn',
  '/quant/editor',
  '/quant/optimise',
  '/launch',
  '/ops',
  '/trade/bots/signals/publish',
  '/trade/bots/webhooks',
];

describe('no room renders while the stored session is still restoring (#8658)', () => {
  for (const path of BOTH) {
    it(`${path} shows only the opening state, no signed-out control, and runs no read`, async () => {
      await open(path);
      expect(host.querySelector('.room-loading[role="status"]')?.textContent).toContain('Opening room');
      expect(host.textContent).not.toMatch(/Sign in|Sign up|Log in|Connect wallet|signed out/i);
      expect(host.querySelector('main h1, .tb-login, .tb-account')).toBeNull();
      expect(reads.count).toBe(0);
    });
  }

  it('renders the room once the boot refresh has answered', async () => {
    await open('/help');
    state.restoring = false;
    await act(async () => root.render(appElement()));
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('header')).not.toBeNull());
    });
    expect(host.textContent).not.toContain('Opening room');
  });

  // Catches: a search typed at / while the session restores is wiped when / opens Home; a remount no type or lint sees
  it('keeps the search typed at / open with its words when the restored session opens Home', async () => {
    await open('/');
    await act(async () => host.querySelector<HTMLButtonElement>('button.tb-search')!.click());
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(document.body.querySelector('input[name="global-search"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    const box = document.body.querySelector<HTMLInputElement>('input[name="global-search"]')!;
    await act(async () => {
      box.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'Loans');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.body.querySelector('.tb-search-panel')?.textContent).toContain('Money > Loans');
    state.restoring = false;
    state.signedIn = true;
    await act(async () => root.render(appElement()));
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('[data-testid="home-total"]')).not.toBeNull());
    });
    expect(location.pathname).toBe('/home');
    expect(document.body.querySelector<HTMLInputElement>('input[name="global-search"]')?.value).toBe('Loans');
    expect(document.body.querySelector('.tb-search-panel')?.textContent).toContain('Money > Loans');
  });
});

// Catches: an outage mistaken for a signed-out visitor loses the requested arrival before the session can recover.
it.each(['/', '/register?redirect=%2Fmoney'])(
  'keeps %s retryable during an outage, then opens the requested room for the restored session',
  async (path) => {
    state.restoring = false;
    state.restoreFailed = true;
    await open(path);
    expect(location.pathname + location.search).toBe(path);
    expect(host.textContent).toContain('We could not check your sign-in');
    expect(document.querySelector('[data-testid="way-in"]')).toBeNull();
    state.restoreFailed = false;
    state.signedIn = true;
    await act(async () => root.render(appElement()));
    expect(location.pathname).toBe(path === '/' ? '/home' : '/money');
  },
);
