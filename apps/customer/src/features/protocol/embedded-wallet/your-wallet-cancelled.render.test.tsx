// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import {
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_VENUE_WALLET_CHALLENGE,
  PROTOCOL_VENUE_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';

const WALLET = { address: `0x${'ab'.repeat(20)}`, providerWalletId: 'w-1', test: true };
const PROVIDER = { displayName: 'TEST provider' };
const sessionApi = {
  call: async (record: { path: string }) => {
    if (record.path === PROTOCOL_EMBEDDED_WALLET_STATUS.path)
      return { ok: true, data: { provider: PROVIDER, wallet: null, gasSponsor: { set: false } } };
    if (record.path === PROTOCOL_EMBEDDED_WALLET_CREATE.path) return { ok: true, data: { wallet: WALLET } };
    if (record.path === PROTOCOL_VENUE_WALLET_STATUS.path) return { ok: true, data: { connections: [] } };
    if (record.path === PROTOCOL_VENUE_WALLET_CHALLENGE.path) return { ok: true, data: { challenge: 'c', message: 'm' } };
    throw new Error(`unexpected ${record.path}`);
  },
};
vi.mock('./provider-client', () => ({
  embeddedWalletClient: () => ({
    createPasskey: async () => ({ ok: true, data: {} }),
    signMessage: async () => ({ ok: false, failure: 'passkey' }),
  }),
}));

import { YourWallet } from './YourWallet';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '..';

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
  await act(async () =>
    root.render(
      <TestWalletProvider value={{ status: 'idle', address: null, guard: null, connected: null, wallets: [], problem: null }}>
        <TestSessionProvider value={{ userId: 'u-1', api: sessionApi }}>
          <YourWallet>{() => 'connected'}</YourWallet>
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
  await press('Create with a passkey');
  await press('Sign to connect');
  await vi.waitFor(() => expect(host.querySelector('[role=alert]')?.textContent).toContain('Nothing was signed or sent.'));
  expect(host.textContent).not.toMatch(/nothing was made/i);
  expect(host.querySelector('[data-embedded-address]')?.textContent).toBe(WALLET.address);
  await press('Sign to connect');
  act(() => root.unmount());
  host.remove();
});
