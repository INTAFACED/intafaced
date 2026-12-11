// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Signed out, with the boot refresh answered: the shell draws at once and no room reads anything.
vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    canWrite: () => false,
  };
  const value = () => ({
    session: null,
    userId: null,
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
  return host.querySelector('main');
}

// Issue 14329: Order detail and Market analytics drew in the older wrapper (`.legacy-room`), so a venue order's address,
// which is the desk with the order's side sheet, laid the desk under that wrapper's element styles. Each now draws in the
// desk's frame, as /trade/orders does.
describe("the trading pages the desk holds open in the desk's frame", () => {
  it.each([
    '/trade/orders',
    `/trade/orders/0x${'ab'.repeat(16)}`,
    '/trade/orders/o1',
    '/trade/analytics/BTC-USDC',
    '/trade/analytics/BTC-PERP',
  ])('%s draws in .desk-room, not the older wrapper', async (path) => {
    const main = await open(path);
    expect(main?.querySelector('.desk-room')).not.toBeNull();
    expect(main?.querySelector('.legacy-room, .if-business')).toBeNull();
  });
});
