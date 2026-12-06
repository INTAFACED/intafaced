// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

// The card asks the passkey twice: to make the wallet, then to sign. Cancelling the second leaves the wallet made.
const WALLET = { address: `0x${'ab'.repeat(20)}`, providerWalletId: 'w-1', test: true };
const PROVIDER = { displayName: 'TEST provider' };
vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'u-1', api: {} }),
}));
vi.mock('../wallet/WalletProvider', () => ({
  useWallet: () => ({ status: 'idle', address: null, guard: null, connected: null, wallets: [], problem: null }),
}));
vi.mock('./embedded-wallet-api', () => ({
  createEmbeddedWalletApi: () => ({
    status: async () => ({ ok: true, data: { provider: PROVIDER, wallet: null, gasSponsor: { set: false } } }),
    create: async () => ({ ok: true, data: { wallet: WALLET } }),
  }),
}));
vi.mock('../venue-wallet/venue-wallet-api', () => ({
  createVenueWalletApi: () => ({
    status: async () => ({ ok: true, data: { connections: [] } }),
    challenge: async () => ({ ok: true, data: { challenge: 'c', message: 'm' } }),
  }),
}));
vi.mock('./provider-client', () => ({
  embeddedWalletClient: () => ({
    createPasskey: async () => ({ ok: true, data: {} }),
    signMessage: async () => ({ ok: false, failure: 'passkey' }),
  }),
}));

import { YourWallet } from './YourWallet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('cancelling the signature after the wallet is made says nothing was signed, and the made wallet stays with its key to sign again', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const press = async (name: string) => {
    const button = await vi.waitFor(() => {
      const found = [...host.querySelectorAll('button')].find((b) => b.textContent === name && !b.disabled);
      expect(found).toBeDefined();
      return found!;
    });
    await act(async () => button.click());
  };
  await act(async () => root.render(<YourWallet>{() => 'connected'}</YourWallet>));
  await press('Create with a passkey');
  await press('Sign to connect');
  await vi.waitFor(() => expect(host.querySelector('[role=alert]')?.textContent).toContain('Nothing was signed or sent.'));
  expect(host.textContent).not.toMatch(/nothing was made/i);
  expect(host.querySelector('[data-embedded-address]')?.textContent).toBe(WALLET.address);
  await press('Sign to connect');
  act(() => root.unmount());
  host.remove();
});
