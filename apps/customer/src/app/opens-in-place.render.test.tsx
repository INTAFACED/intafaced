// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    rest: () => new Promise(() => undefined),
    canWrite: () => false,
  };
  const session = {
    session: { userId: '11111111-1111-4111-8111-111111111111' },
    userId: '11111111-1111-4111-8111-111111111111',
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
  };
  return { ...real, useSession: () => session as never, useApi: () => api as never };
});

import { App } from './App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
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
}

describe('a deleted address opens its target in place (beta blueprint, issue 15059)', () => {
  for (const [path, title] of [
    ['/platform', 'Home · INTAFACED'],
    ['/uc/trade', 'Display · INTAFACED'],
    ['/cannot-sign-in', 'Password recovery · INTAFACED'],
    ['/recover-account', 'Password recovery · INTAFACED'],
  ] as const) {
    // Catches: App redirecting a deleted address or drawing its old room instead of its target in place; App's routing is not typed against the room table and no other test renders these addresses.
    it(`${path} draws ${title} and keeps ${path} in the bar`, async () => {
      await open(path);
      await vi.waitFor(() => expect(document.title).toBe(title), { timeout: 60_000 });
      expect(location.pathname).toBe(path);
      expect(host.querySelector('.team-desk, [data-testid="team-desk-console"]')).toBeNull();
    }, 90_000);
  }
});
