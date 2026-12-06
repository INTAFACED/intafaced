// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_VENUE_WALLET_CHALLENGE,
  PROTOCOL_VENUE_WALLET_OPEN,
  PROTOCOL_VENUE_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import { createApiClient } from '../../../shared/api';

// Issue 13855 (J-wallet-22 #4): on the beta the setting names the owner's provider, but a person svc-identity routes to
// the TEST provider gets their wallet made there. The room kept the provider it read before the wallet existed, so
// "Connect to the venue" asked the owner's provider to sign for a `testw_` wallet it holds no key for, and every press
// was refused. The room must sign where the wallet it just made is kept.

const api = vi.hoisted(() => ({ client: null as unknown }));
const signedAt = vi.hoisted(() => ({ providers: [] as string[] }));

vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'u-13855', api: api.client }),
}));
vi.mock('./provider-client', async (original) => {
  const real = await original<typeof import('./provider-client')>();
  return {
    ...real,
    embeddedWalletClient: (provider: { id: string } | null) =>
      provider
        ? {
            createPasskey: async () => ({ ok: true, data: { credentialId: 'TEST-credential', publicKey: 'TEST-key', algorithm: -7 } }),
            signMessage: async () => {
              signedAt.providers.push(provider.id);
              return { ok: true, data: { signature: `0x${'11'.repeat(65)}`, address: ADDRESS } };
            },
            signTypedData: async () => ({ ok: false, failure: 'unsupported' }),
            exportKey: async () => ({ ok: false, failure: 'unsupported' }),
            addRecoveryPasskey: async () => ({ ok: false, failure: 'unsupported' }),
            sendTransaction: async () => ({ ok: false, failure: 'unsupported' }),
            read: async () => null,
          }
        : null,
  };
});

import { EmbeddedWalletRoom } from './EmbeddedWalletRoom';

const ADDRESS = '0x00000000000000000000000000000000000000A1';
const EXPIRES = '2099-01-01T00:00:00.000Z';
const OWNER_PROVIDER = {
  id: 'turnkey',
  displayName: 'your wallet provider',
  test: false,
  capabilities: { export: false, recovery: false },
};
const TEST_PROVIDER = { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: true } };
const WALLET = {
  address: ADDRESS,
  providerWalletId: 'testw_13855',
  provider: 'test',
  idempotencyKey: 'wallet:embedded:u-13855',
  createdAt: '2026-12-06T00:00:00.000Z',
  test: true,
  holdsKey: false,
};
const GAS = { set: false, code: 'wallet.gas_sponsor_unset' };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
let made = false;
beforeEach(() => {
  made = false;
  signedAt.providers = [];
  const reply = (data: unknown) =>
    new Response(JSON.stringify({ result: { data } }), { status: 200, headers: { 'content-type': 'application/json' } });
  api.client = createApiClient({
    fetch: async (input) => {
      const path = new URL(String(input instanceof Request ? input.url : input), 'http://test.local').pathname;
      const is = (record: { path: string }) => path.endsWith(`/trpc/${record.path}`);
      // As svc-protocol answers: before a wallet the setting's provider, after it the provider keeping the wallet.
      if (is(PROTOCOL_EMBEDDED_WALLET_STATUS))
        return reply(
          made ? { provider: TEST_PROVIDER, wallet: WALLET, gasSponsor: GAS } : { provider: OWNER_PROVIDER, wallet: null, gasSponsor: GAS },
        );
      if (is(PROTOCOL_EMBEDDED_WALLET_CREATE)) {
        made = true;
        return reply({ wallet: WALLET, created: true });
      }
      if (is(PROTOCOL_VENUE_WALLET_STATUS)) return reply({ connections: [], made: null });
      if (is(PROTOCOL_VENUE_WALLET_CHALLENGE)) return reply({ message: 'TEST sign-in message', challenge: 'sealed', expiresAt: EXPIRES });
      if (is(PROTOCOL_VENUE_WALLET_OPEN))
        return reply({
          address: ADDRESS,
          chainId: 421614,
          connectedAt: '2026-12-06T00:00:00.000Z',
          expiresAt: EXPIRES,
          status: 'live',
          holdsKey: false,
        });
      return new Response('not here', { status: 404 });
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

const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

describe('Connect to the venue signs where the wallet just made is kept (#13855)', () => {
  it('a wallet made at the TEST provider while the setting names the owner’s provider signs at the TEST provider', async () => {
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<EmbeddedWalletRoom />));
    await vi.waitFor(() => expect(button('Create with a passkey')).toBeDefined());
    await act(async () => button('Create with a passkey')!.click());
    await vi.waitFor(() => expect(button('Connect to the venue')?.disabled).toBe(false));
    await act(async () => button('Connect to the venue')!.click());
    await vi.waitFor(() => expect(signedAt.providers).toEqual(['test']));
    expect(host.textContent).not.toContain('Your wallet provider refused');
  });
});
