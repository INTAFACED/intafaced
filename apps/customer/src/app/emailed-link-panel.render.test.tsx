// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
});

describe('an emailed link keeps its own panel once its token has left the address bar (#15313)', () => {
  // Catches: hiding the token by dropping the whole query, which also drops the `at` that names the panel; no type ties the two.
  it.each([
    ['/status/confirm?token=abc', '/status/confirm', '#status-confirm'],
    ['/status/manage?token=abc', '/status/manage', '#status-manage'],
    ['/status/unsubscribe?token=abc', '/status/unsubscribe', '#status-unsubscribe'],
    ['/status?token=abc&at=confirm', '/status?at=confirm', '#status-confirm'],
    ['/findPwd?at=recovery-link&token=abc', '/findPwd?at=recovery-link', '#recovery-link'],
  ])('%s', { timeout: 60_000 }, async (link, left, panel) => {
    history.replaceState(null, '', link);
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
    const settled = (check: () => void) =>
      vi.waitFor(
        async () => {
          await act(async () => undefined);
          check();
        },
        { timeout: 20_000 },
      );
    await settled(() => expect(host.querySelector('h1')).not.toBeNull());
    await settled(() => expect(location.search).not.toContain('token'));
    const readAddressAgain = () => act(async () => void window.dispatchEvent(new PopStateEvent('popstate')));
    await readAddressAgain();
    expect(host.querySelector(panel)).not.toBeNull();
    expect(location.pathname + location.search).toBe(left);
  });
});
