// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Eip1193Provider } from './eip1193';
import { useWalletEvents } from './wallet-events';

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

function fakeProvider() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const provider: Eip1193Provider = {
    request: async () => null,
    on: (event, listener) => void (listeners.get(event) ?? listeners.set(event, new Set()).get(event)!).add(listener),
    removeListener: (event, listener) => void listeners.get(event)?.delete(listener),
  };
  const emit = (event: string, value: unknown) => listeners.get(event)?.forEach((listener) => listener(value));
  const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { provider, emit, count };
}

function Probe({ provider, label, seen }: { provider: Eip1193Provider | null; label: string; seen: string[] }) {
  useWalletEvents(provider, {
    accountsChanged: (accounts) => seen.push(`${label}:accounts:${String(accounts)}`),
    chainChanged: (chain) => seen.push(`${label}:chain:${String(chain)}`),
  });
  return null;
}

it('passes the wallet events to the latest handlers, subscribed once, and lets go when the wallet goes', () => {
  const wallet = fakeProvider();
  const seen: string[] = [];
  act(() => root.render(<Probe provider={wallet.provider} label="a" seen={seen} />));
  act(() => wallet.emit('accountsChanged', '0x1'));
  act(() => root.render(<Probe provider={wallet.provider} label="b" seen={seen} />));
  expect(wallet.count()).toBe(2);
  act(() => wallet.emit('chainChanged', '0x14a34'));
  expect(seen).toEqual(['a:accounts:0x1', 'b:chain:0x14a34']);
  act(() => root.render(<Probe provider={null} label="c" seen={seen} />));
  expect(wallet.count()).toBe(0);
});
