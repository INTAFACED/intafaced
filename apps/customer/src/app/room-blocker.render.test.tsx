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
// Each area's routes are a stub: the blocker is the shell's, not the room's. A real room's module still loading when its
// test ended finished during the worker's teardown, and React's warning about it ("A suspended resource finished
// loading inside a test") was a console call the closing worker could not send: EnvironmentTeardownError,
// "onUserConsoleLog" pending, a red with every test green (issue 14481).
vi.mock('../shared/lazy-room', () => ({
  lazyRoom: () =>
    function StubRoutes({ path }: { path?: string }) {
      return <p data-testid="room">{path}</p>;
    },
}));

import { App } from './App';
import { features } from './feature-registry';
import { savePreferences } from '../shared/preferences';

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
  savePreferences({ language: 'en' });
  host.remove();
});

async function blockerOn(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
  // Nothing the test started is left to finish after it (issue 14481).
  expect(host.querySelector('.room-loading')).toBeNull();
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

// Issue 13729: the note is the reader's language, its reason included, never the registry's English beside a translated prefix.
describe("a blocked room says what it waits for in the reader's language", () => {
  it.each([
    ['es', '/bank/ramps', 'A la espera de: un socio de pagos, para poder vincular y verificar una cuenta bancaria'],
    ['fr', '/bank/ramps', 'En attente de : un partenaire de paiement, pour pouvoir lier et vérifier un compte bancaire'],
    ['es', '/quant', 'A la espera de: una versión posterior: el trading algorítmico no forma parte de la primera'],
    ['fr', '/trade/copy', 'En attente de : l’approbation de la part de commission du meneur et des pays où le copy trading est autorisé'],
  ] as const)('%s reads %s whole in its language', async (language, path, text) => {
    savePreferences({ language });
    const note = await blockerOn(path);
    expect(note?.textContent).toBe(text);
  });
});
