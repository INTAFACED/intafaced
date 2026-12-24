// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../features/session';
import { App } from './App';

const state = { signedIn: true };
const api = {
  query: () => new Promise(() => undefined),
  mutate: () => new Promise(() => undefined),
  call: () => new Promise(() => undefined),
  rest: () => new Promise(() => undefined),
  canWrite: () => false,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await import('../features/public/PublicRoutes');
}, 60_000);

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  state.signedIn = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(path: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          session: state.signedIn ? { userId: '11111111-1111-4111-8111-111111111111' } : null,
          userId: state.signedIn ? '11111111-1111-4111-8111-111111111111' : null,
          api,
        }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
}

describe("the public reading screens open in the app's frame (#10314; blueprint, The spine)", () => {
  // Catches: a coin's page answering a stranger with only "Sign in to continue" (#16700), or an account page opening with it
  it("opens a coin's page for a signed-out visitor, and still asks for a sign-in on Money", async () => {
    state.signedIn = false;
    await show('/coin/BTC');
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(host.querySelector('main')?.textContent).toContain('BTC');
      },
      { timeout: 10_000 },
    );
    expect(host.textContent).not.toContain('sign in first');
    await show('/money');
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(host.textContent).toContain('sign in first');
      },
      { timeout: 10_000 },
    );
  });

  // Catches: a frame that is built anew in the moment of signing in. The login page in it lost what it still had to do, so whoever signed
  // in stayed on the empty form (#17217).
  it('signing in keeps the login page, and leaving an account builds the frame anew', async () => {
    state.signedIn = false;
    await show('/login');
    const form = await vi.waitFor(
      async () => {
        await act(async () => undefined);
        const found = host.querySelector('header')?.isConnected ? host.querySelector('main form') : null;
        expect(found).not.toBeNull();
        return found!;
      },
      { timeout: 10_000 },
    );
    state.signedIn = true;
    await show('/login');
    expect(host.contains(form)).toBe(true);
    state.signedIn = false;
    await show('/login');
    expect(host.contains(form)).toBe(false);
  });
});
