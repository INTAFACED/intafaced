// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { navigate } from './location';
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

async function settle(check: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      check();
    },
    { timeout: 10_000, interval: 50 },
  );
}
async function open(path: string) {
  history.replaceState(null, '', path);
  const never = () => new Promise<never>(() => undefined);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api: { query: never, mutate: never, call: never, rest: never, canWrite: () => false } }}>
        <App />
      </TestSessionProvider>,
    ),
  );
}
const words = () => host.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const topBar = () => host.querySelector('header');

describe('moving from the Exchange-framed wallet into a Web3-framed wallet room (issues 15952, 15951)', () => {
  // Catches: the Web3 frame's file loading with no frame around the loading words, so the whole page reads only "Opening room…" and loses its top bar (the nightly desk fuzz's non_empty_desk on /wallet/accounts and /wallet/activity); types, lint and the room tests that open a Web3 room already loaded all pass.
  it.each(['/wallet/accounts', '/wallet/activity'])(
    'keeps a top bar and words on the way into %s, then draws the Web3 frame',
    async (room) => {
      await open('/wallet');
      expect(topBar()).not.toBeNull();

      act(() => navigate(room));
      expect(topBar()).not.toBeNull();
      expect(words().length).toBeGreaterThanOrEqual(20);

      await settle(() => expect(host.querySelector('[data-shell="web3"] header')).not.toBeNull());
      await settle(() => expect(words()).not.toContain('Opening room'));
    },
  );
});
