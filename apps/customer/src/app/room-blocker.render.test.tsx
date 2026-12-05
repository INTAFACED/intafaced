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
import { features } from './feature-registry';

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

async function blockerOn(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
  return host.querySelector('main [data-room-blocker]');
}
const waitsForOf = (id: string) => features.find((feature) => feature.id === id)?.waitsFor;

// Issue 13449, J-home-ia-13 #1: each blocked Advanced row opens to its blocker, in the customer words of its feature row.
describe('a blocked room names what it waits for', () => {
  it.each([
    ['/execution', 'execution-quote'],
    ['/otc', 'execution-quote'],
    ['/trade/copy', 'copy'],
    ['/trade/options', 'margin-futures-options'],
    ['/uc/withdraw/address', 'withdraw'],
    ['/bank/ramps', 'bank-ramps'],
    ['/bank/analytics', 'bank-analytics'],
    ['/bank/business', 'bank-business'],
    ['/quant', 'quant'],
    ['/quant/editor', 'quant'],
  ])('%s names its row %s and its reason', async (path, id) => {
    const note = await blockerOn(path);
    expect(note?.getAttribute('data-room-blocker')).toBe(id);
    expect(note?.getAttribute('role')).toBe('note');
    expect(waitsForOf(id)).toBeTruthy();
    expect(note?.textContent).toBe(`Waits for: ${waitsForOf(id)}`);
  });
  it('a live room names none', async () => {
    expect(await blockerOn('/trade/bots')).toBeNull();
  });
  it('a blocked row with no customer words names none: its reason is for the team', async () => {
    expect(features.find((feature) => feature.id === 'deposit')?.waitsFor).toBeUndefined();
    expect(await blockerOn('/uc/recharge')).toBeNull();
  });
});
