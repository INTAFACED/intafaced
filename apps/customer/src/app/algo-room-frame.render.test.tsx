// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

// Read by path: happy-dom's URL takes no file URL.
const SHELL = readFileSync(fileURLToPath(import.meta.url).replace(/[^/]+$/, 'shell.css'), 'utf8');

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

// Issue 13993: the look gate found every Algo dev room in the older wrapper (`.legacy-room`), its blocker note on a
// 4px corner off the desk's radius scale. Each room now opens in its own frame, on the kit's roles.
describe('the Algo dev rooms open on the desk kit', () => {
  // The three Preview rooms open signed out (J-algo-dev-15 #1); the others draw their sign-in in the same frame.
  it.each(['/quant/editor', '/quant/tester', '/quant/optimise'])('%s opens in its own frame, not the older wrapper', async (path) => {
    const main = await open(path);
    expect(main?.querySelector('[data-room-blocker="quant"]')).not.toBeNull();
    expect(main?.querySelector('.legacy-room, .if-business')).toBeNull();
    expect(main?.querySelector('.algo-room')).not.toBeNull();
  });

  it("a blocked room's note takes a corner from the kit's radius roles", () => {
    const rule = /\.room-blocker \{([^}]*)\}/.exec(SHELL)?.[1] ?? '';
    expect(rule).toMatch(/border-radius: var\(--lit-radius-[a-z]+\);/);
  });
});
