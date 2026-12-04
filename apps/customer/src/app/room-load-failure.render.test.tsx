// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The room's file: how many requests for it fail before one succeeds, and how many were made. Each test opens a new room.
const file = vi.hoisted(() => ({ failures: 0, requests: 0, Screen: null as unknown }));

vi.mock('./screens', () => ({ screens: new Proxy({}, { get: () => file.Screen }), preloadScreen: () => undefined }));

async function load() {
  file.requests += 1;
  if (file.requests <= file.failures) throw new Error('Unable to preload CSS for /assets/FollowCopies-B2cxzkqf.css');
  return { default: ({ path }: { path: string }) => <h1>Markets room at {path}</h1> };
}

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
import { lazyRoom } from '../shared/lazy-room';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  file.failures = 0;
  file.requests = 0;
  file.Screen = lazyRoom(load, { delays: [0, 0], servedEntry: async () => null });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

async function settle(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => undefined);
    check();
  });
}
async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
}
const heading = () => host.querySelector('h1')?.textContent ?? '';
const menu = () => host.querySelector('nav[aria-label="Main navigation"]');
const tryAgain = () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again');

describe('a room whose file fails to load', () => {
  it('opens once the file loads on a second request, with no failure shown', async () => {
    file.failures = 1;
    await open('/trade');
    await settle(() => expect(heading()).toBe('Markets room at /trade'));
    expect(file.requests).toBe(2);
    expect(host.textContent).not.toContain('This room could not open');
    expect(menu()).not.toBeNull();
  });

  it('keeps the menu and offers Try again when every request fails, and Try again asks for the file afresh', async () => {
    file.failures = Number.POSITIVE_INFINITY;
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open('/trade');
    await settle(() => expect(heading()).toBe('This room could not open'));
    expect(file.requests).toBe(3);
    expect(menu()).not.toBeNull();
    expect(host.textContent).toContain('Trying again does not sign you out.');
    expect(tryAgain()).toBeDefined();

    file.failures = file.requests;
    await act(async () => tryAgain()?.click());
    await settle(() => expect(heading()).toBe('Markets room at /trade'));
    expect(file.requests).toBe(4);
    expect(menu()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
