// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({
  markets: { failures: 0, requests: 0 },
  charts: { failures: 0, requests: 0 },
}));
const room = (file: { failures: number; requests: number }, name: string) => {
  file.requests += 1;
  if (file.requests <= file.failures) throw new Error('Unable to preload CSS for /assets/FollowCopies-B2cxzkqf.css');
  return { default: ({ path }: { path: string }) => <h1>{`${name} room at ${path}`}</h1> };
};
vi.mock('../features/trade/screen/markets', () => room(files.markets, 'Markets'));
vi.mock('../features/charts/screen', () => room(files.charts, 'Charts'));

import { App } from './App';
import { TestSessionProvider } from '../features/session';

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
  vi.restoreAllMocks();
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
async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          api: {
            query: () => new Promise(() => undefined),
            mutate: () => new Promise(() => undefined),
            call: () => new Promise(() => undefined),
            rest: () => new Promise(() => undefined),
            canWrite: () => false,
          },
        }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
}
const heading = () => host.querySelector('main h1')?.textContent ?? '';
const menu = () => host.querySelector('[data-system="app"] .app-topbar-l');
const tryAgain = () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again');

describe('a room whose file fails to load', () => {
  it('opens once the file loads on a second request, with no failure shown', async () => {
    files.markets.failures = 1;
    await open('/trade');
    await settle(() => expect(heading()).toBe('Markets room at /trade'));
    expect(files.markets.requests).toBe(2);
    expect(host.textContent).not.toContain('This room could not open');
    expect(menu()).not.toBeNull();
  });

  it('keeps the menu and offers Try again when every request fails, and Try again asks for the file afresh', async () => {
    files.charts.failures = Number.POSITIVE_INFINITY;
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('index.html cannot be read here'));
    await open('/charts');
    await settle(() => expect(heading()).toBe('This room could not open'));
    expect(menu()).not.toBeNull();
    expect(host.textContent).toContain('Trying again does not sign you out.');
    expect(tryAgain()).toBeDefined();
    const asked = files.charts.requests;
    expect(asked).toBeGreaterThan(1);

    files.charts.failures = asked;
    await act(async () => tryAgain()?.click());
    await settle(() => expect(heading()).toBe('Charts room at /charts'));
    expect(files.charts.requests).toBe(asked + 1);
    expect(menu()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
