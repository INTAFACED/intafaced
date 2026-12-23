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

const BOTH = ['/', '/help', '/fees/my-tier', '/app', '/wallet'];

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
