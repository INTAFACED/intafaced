// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { createApiClient } from '../../shared/api';

// #13182: when the wallet read fails, Try again on /wallet/venue and /wallet/embedded reads again on the page the person
// is on. It was a link to that same page, which pushed the same URL, so nothing re-read and only a browser reload
// recovered. Every read here goes through the real API client and is answered 502, which the client names `unreachable`.
const reads = vi.hoisted(() => ({ paths: [] as string[] }));
const api = vi.hoisted(() => ({ client: null as unknown }));

vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ userId: 'u-13182', api: api.client }),
}));
vi.mock('./wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('./wallet/WalletProvider')>()),
  useWallet: () => ({
    status: 'idle',
    address: null,
    chainId: null,
    guard: null,
    connected: null,
    wallets: [],
    problem: null,
    connect: async () => {},
    disconnect: () => {},
    switchNetwork: async () => {},
  }),
}));

import { VenueWalletRoom } from './venue-wallet/VenueWalletRoom';
import { EmbeddedWalletRoom } from './embedded-wallet/EmbeddedWalletRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  reads.paths = [];
  api.client = createApiClient({
    fetch: async (input) => {
      reads.paths.push(new URL(String(input instanceof Request ? input.url : input), 'http://test.local').pathname);
      return new Response('Bad Gateway', { status: 502, headers: { 'content-type': 'text/plain' } });
    },
  });
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
async function mount(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(node));
  await settle();
  await settle();
}
const statusReads = (path: string) => reads.paths.filter((p) => p.endsWith(path)).length;
const VENUE_STATUS = PROTOCOL_VENUE_WALLET_STATUS.path;
const EMBEDDED_STATUS = PROTOCOL_EMBEDDED_WALLET_STATUS.path;
const tryAgain = () => [...host.querySelectorAll('a')].find((a) => a.textContent === 'Try again')!;

describe('Try again after the wallet read fails reads again (#13182)', () => {
  it('/wallet/venue: the failed connections read says so, names no bare transport word, and Try again sends a new read', async () => {
    await mount(<VenueWalletRoom />);
    expect(host.textContent).toContain('Your wallet connections could not be read');
    expect(host.querySelector('.lt-ref')).toBeNull();
    const before = statusReads(VENUE_STATUS);
    expect(before).toBeGreaterThan(0);
    const url = location.href;
    await act(async () => tryAgain().click());
    await settle();
    await settle();
    expect(statusReads(VENUE_STATUS)).toBeGreaterThan(before);
    expect(location.href).toBe(url);
    expect(host.textContent).toContain('Your wallet connections could not be read');
  });

  it('/wallet/embedded: the failed wallet read says so, names no bare transport word, and Try again sends a new wallet read', async () => {
    await mount(<EmbeddedWalletRoom />);
    expect(host.textContent).toContain('Your wallet could not be read');
    expect(host.querySelector('.lt-ref')).toBeNull();
    const before = statusReads(EMBEDDED_STATUS);
    expect(before).toBeGreaterThan(0);
    const url = location.href;
    await act(async () => tryAgain().click());
    await settle();
    await settle();
    expect(statusReads(EMBEDDED_STATUS)).toBeGreaterThan(before);
    expect(location.href).toBe(url);
    expect(host.textContent).toContain('Your wallet could not be read');
  });
});
