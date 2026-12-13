// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

beforeAll(async () => {
  await import('./Finder');
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function settle(check: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      check();
    },
    { timeout: 5_000, interval: 50 },
  );
}
const card = () => host.querySelector('[data-testid="not-found"]');
const named = (name: string) =>
  [...(card()?.querySelectorAll('a, button') ?? [])].find((el) => el.textContent?.trim().startsWith(name)) as HTMLElement | undefined;

describe('Not found (#15411, app-states.html#notfound)', () => {
  // Catches: Search for it on Not found doing nothing when the bar's search stops listening for the open event or is
  // renamed; types only see a function call and no journey presses this key.
  it('names the address, goes home, and Search for it opens the bar search as Ctrl K does', async () => {
    history.replaceState(null, '', '/no-such-page');
    await act(async () => root.render(<App />));
    await settle(() => expect(card()).not.toBeNull());
    expect(card()?.querySelector('h1')?.textContent).toBe('Not found');
    expect(card()?.textContent).toContain('Nothing lives at this address.');
    expect(card()?.textContent).toContain('/no-such-page');
    expect(named('Go home')?.getAttribute('href')).toBe('/home');
    expect(named('Agents')?.getAttribute('href')).toBe('/agents');
    expect(named('Money')?.getAttribute('href')).toBe('/money');
    expect(named('Trade on the desk')?.getAttribute('href')).toBe('/trade/futures');

    const field = () => host.querySelector<HTMLButtonElement>('button.tb-search');
    const search = () => host.querySelector<HTMLInputElement>('input[role="combobox"]');
    await settle(() => expect(field()).not.toBeNull());
    expect(field()?.getAttribute('aria-expanded')).toBe('false');
    expect(search()).toBeNull();
    await act(async () => named('Search for it')?.click());
    await settle(() => expect(search()?.getAttribute('aria-expanded')).toBe('true'));
    expect(field()?.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(search());
  });
});
