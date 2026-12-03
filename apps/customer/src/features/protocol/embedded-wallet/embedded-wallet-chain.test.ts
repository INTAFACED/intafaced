// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProtocolEmbeddedWalletProvider, ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import type { EmbeddedWalletClient } from './provider-client';

/**
 * The INTAFACED wallet stays on the network a room switched it to, through a reload or a new page in the same tab,
 * as an extension wallet does. The beta walk's tester was switched to the venue's network, then found the wallet back on
 * the app's and was asked to switch again mid-path.
 */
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
  sendTransaction: unused,
  read: vi.fn(async () => '0x66eee'),
});

/** A fresh page: the announcer's module, and its one provider per wallet, made again. */
async function page() {
  vi.resetModules();
  const { announcedWallet } = await import('./EmbeddedWalletAnnouncer');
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

  it('starts on the app network when no room switched it, and ignores a kept value that is not a chain', async () => {
    expect(await (await page()).request({ method: 'eth_chainId' })).toBe('0x14a34');
    sessionStorage.setItem(`if.embedded-wallet.chain.${WALLET.providerWalletId}`, 'not-a-chain');
    expect(await (await page()).request({ method: 'eth_chainId' })).toBe('0x14a34');
  });
});
