// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Signed in, with the boot refresh answered; no call ever answers, so each room stays in its first state.
vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    canWrite: () => false,
  };
  const value = () => ({
    session: { accessToken: 'TEST', userId: 'u-test' },
    userId: 'u-test',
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
    mode: 'Business',
    profiles: { list: [], business: null, select: () => undefined },
    enterSubAccount: async () => ({ ok: false }),
    leaveSubAccount: async () => ({ ok: false }),
  });
  return { ...real, useSession: () => value() as never, useApi: () => api as never };
});
// Each area's routes are a stub that names the path it was given: this test is about the wrapper a room is drawn in.
vi.mock('../shared/lazy-room', () => ({
  lazyRoom: () =>
    function StubRoutes({ path }: { path?: string }) {
      return <p data-testid="room">{path}</p>;
    },
}));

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
  const room = host.querySelector('main [data-testid="room"]');
  expect(room?.textContent).toBe(path);
  return room!;
}

// Issue 13986: Business banking draws only the kit's parts and templates, so the look gate's kit check must find none
// of its rooms inside the older wrapper (`.legacy-room`, or `.if-business`), whose element styles would reach it.
describe('Business banking renders outside the older wrapper', () => {
  it.each([
    '/bank/business',
    '/bank/business/bill',
    '/bank/business/bills',
    '/bank/business/books',
    '/bank/business/cards',
    '/bank/business/contractor-join',
    '/bank/business/join',
    '/bank/business/loan',
    '/bank/business/payment',
    '/bank/business/payouts',
    '/bank/business/spend',
    '/bank/business/team',
    '/identbusiness',
  ])('%s', async (path) => {
    const room = await open(path);
    expect(room.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it('a room not yet on the kit keeps the older wrapper', async () => {
    const room = await open('/bank/statements');
    expect(room.closest('.legacy-room')).not.toBeNull();
  });
});
