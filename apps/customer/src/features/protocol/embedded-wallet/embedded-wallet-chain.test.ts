// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProtocolEmbeddedWalletProvider, ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import type { EmbeddedWalletClient } from './provider-client';

const ADDRESS = '0xAbCdEf0123456789abcdef0123456789ABCDEF01';
const PROVIDER: ProtocolEmbeddedWalletProvider = {
  id: 'test',
  displayName: 'TEST wallet provider',
  test: true,
  capabilities: { export: true, recovery: true },
};
const WALLET: ProtocolEmbeddedWalletRecord = {
  address: ADDRESS,
  providerWalletId: 'testw_chain',
  provider: 'test',
  idempotencyKey: 'wallet:embedded:chain',
  createdAt: '2026-12-03T00:00:00.000Z',
  test: true,
  holdsKey: false,
};
const unused = async () => ({ ok: false as const, failure: 'unsupported' as const });
const client = (): EmbeddedWalletClient => ({
  createPasskey: unused,
  signMessage: unused,
  signTypedData: unused,
  exportKey: unused,
  addRecoveryPasskey: unused,
  sendTransaction: async () => ({ ok: false, failure: 'down' }),
  read: vi.fn(async () => '0x66eee'),
});

async function page() {
  vi.resetModules();
  const { announcedWallet } = await import('./announced-wallet');
  return announcedWallet(PROVIDER, WALLET, 'INTAFACED wallet (TEST)', client)!.provider;
}

afterEach(() => sessionStorage.clear());

describe('the INTAFACED wallet keeps its network in the tab (#12614)', () => {
  it('starts a new page on the venue network a room switched it to, still connected', async () => {
    const first = await page();
    expect(await first.request({ method: 'eth_chainId' })).toBe('0x14a34');
    await first.request({ method: 'eth_requestAccounts' });
    await first.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x66eee' }] });

    const reloaded = await page();
    expect(await reloaded.request({ method: 'eth_chainId' })).toBe('0x66eee');
    expect(await reloaded.request({ method: 'eth_accounts' })).toEqual([ADDRESS.toLowerCase()]);
  });
});

// Catches: somebody back with their passkey wallet is told that it couldn't be read, while its money is there.
it('asks our service what lies on the chain for a wallet that opens with a passkey', async () => {
  vi.resetModules();
  const { announcedWallet } = await import('./announced-wallet');
  const read = vi.fn(async (method: string) => (method === 'eth_chainId' ? '0x14a34' : '0x2710'));
  const owner: ProtocolEmbeddedWalletProvider = { ...PROVIDER, id: 'turnkey', test: false };
  const one = announcedWallet(owner, { ...WALLET, provider: 'turnkey', test: false }, 'With a passkey', undefined, undefined, read)!;
  expect(await one.provider.request({ method: 'eth_getBalance', params: [ADDRESS, 'latest'] })).toBe('0x2710');
  expect(read).toHaveBeenLastCalledWith('eth_getBalance', [ADDRESS, 'latest'], 84532);
});

// Catches: an account opens again, or somebody signs in anew, and the wallet of this page still shows the ticket it was announced with.
it('takes a ticket for each thing it signs, and keeps none', async () => {
  vi.resetModules();
  const { announcedWallet } = await import('./announced-wallet');
  const shown: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      shown.push((JSON.parse(init.body) as { ticket: string }).ticket);
      return new Response(JSON.stringify({ signature: '0x1234', address: ADDRESS }), { status: 200 });
    }),
  );
  let given = 0;
  const ticketFor = vi.fn(async (act: string) => `${act} ${(given += 1)}`);
  const one = announcedWallet({ ...PROVIDER, noPasskey: true }, WALLET, 'Mine', undefined, undefined, undefined, undefined, ticketFor)!;
  await one.provider.request({ method: 'eth_requestAccounts' });
  const typed = JSON.stringify({
    domain: { chainId: 84532 },
    types: { A: [{ name: 'x', type: 'uint256' }] },
    primaryType: 'A',
    message: { x: '1' },
  });
  const sign = () => one.provider.request({ method: 'eth_signTypedData_v4', params: [ADDRESS, typed] });
  expect([await sign(), await sign()]).toEqual(['0x1234', '0x1234']);
  expect(shown).toEqual(['signtyped 1', 'signtyped 2']);
  vi.unstubAllGlobals();
});
