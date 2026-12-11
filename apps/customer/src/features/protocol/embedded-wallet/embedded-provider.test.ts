import { describe, expect, it, vi } from 'vitest';
import type { ProtocolEmbeddedWalletProvider, ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import { runSignRequest } from '../wallet/eip1193';
import { announcedWallet } from './announced-wallet';
import { embeddedProvider } from './embedded-provider';
import type { ClientFailure, ClientResult, EmbeddedWalletClient } from './provider-client';

const ADDRESS = '0xAbCdEf0123456789abcdef0123456789ABCDEF01';
const OWNER = ADDRESS.toLowerCase();
const SIG = `0x${'ab'.repeat(65)}`;
const TYPED = {
  types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }], Order: [{ name: 'size', type: 'string' }] },
  primaryType: 'Order',
  domain: { chainId: 84532 },
  message: { size: '0.001' },
};

const fail = (failure: ClientFailure) => async () => ({ ok: false as const, failure });
function client(overrides: Partial<EmbeddedWalletClient> = {}): EmbeddedWalletClient {
  const signed = async (): Promise<ClientResult<{ signature: string; address: string }>> => ({
    ok: true,
    data: { signature: SIG, address: ADDRESS },
  });
  return {
    createPasskey: fail('unsupported'),
    signMessage: vi.fn(signed),
    signTypedData: vi.fn(signed),
    exportKey: fail('unsupported'),
    addRecoveryPasskey: fail('unsupported'),
    sendTransaction: vi.fn(async () => ({ ok: true as const, data: { hash: `0x${'cd'.repeat(32)}` } })),
    read: vi.fn(async (method: string) => (method === 'eth_chainId' ? '0x14a34' : method === 'eth_getTransactionCount' ? '0x0' : '0x2a')),
    ...overrides,
  };
}
const connected = (c: EmbeddedWalletClient, chainId?: number) =>
  embeddedProvider({ client: c, walletId: 'testw_1', address: ADDRESS, authorised: true, chainId });
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: number }) => e.code,
  );

describe('the embedded wallet as an EIP-1193 provider', () => {




  it('the desk’s own signing path reads a passkey failure as rejected, in the wallet’s words (#14801), and a signature as signed', async () => {
    const rejected = connected(client({ signTypedData: fail('passkey') }));
    expect(await runSignRequest(rejected, OWNER, { kind: 'typedData', typedData: TYPED })).toEqual({
      status: 'rejected',
      detail: 'The passkey check did not pass. Nothing was signed or sent.',
    });
    expect(await runSignRequest(connected(client()), OWNER, { kind: 'typedData', typedData: TYPED })).toEqual({
      status: 'signed',
      signature: SIG,
    });
  });

  it('#11083 the desk says the wallet provider is over its signing limit, not a vague failure', async () => {
    const busy = connected(client({ signTypedData: fail('busy') }));
    expect(await runSignRequest(busy, OWNER, { kind: 'typedData', typedData: TYPED })).toEqual({
      status: 'failed',
      reason: 'busy',
      message:
        'The wallet provider has reached its signing limit, which you cannot fix from here. Nothing was signed or sent. Try again later.',
    });
  });



  it('reads through the provider’s own connection only on its chain', async () => {
    const c = client();
    const p = connected(c);
    expect(await p.request({ method: 'eth_getBalance', params: [OWNER, 'latest'] })).toBe('0x2a');
    expect(c.read).toHaveBeenCalledWith('eth_getBalance', [OWNER, 'latest'], 84532);
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x66eee' }] });
    expect(await code(p.request({ method: 'eth_getBalance', params: [OWNER, 'latest'] }))).toBe(4901);
    const silent = connected(client({ read: async () => null }));
    expect(await code(silent.request({ method: 'eth_call', params: [{ to: OWNER, data: '0x' }, 'latest'] }))).toBe(4900);
  });

  it('#11353 after a switch to the venue’s network, reads go to that network’s own node, never the app chain’s', async () => {
    const nodes: Record<number, Record<string, string>> = {
      84532: { eth_chainId: '0x14a34', eth_getBalance: '0x2a' },
      421614: { eth_chainId: '0x66eee', eth_getBalance: '0x7' },
    };
    const read = vi.fn(async (method: string, _params: unknown[], chainId: number) => nodes[chainId]?.[method] ?? null);
    const p = connected(client({ read }));
    expect(await p.request({ method: 'eth_getBalance', params: [OWNER, 'latest'] })).toBe('0x2a');
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x66eee' }] });
    expect(await p.request({ method: 'eth_getBalance', params: [OWNER, 'latest'] })).toBe('0x7');
    expect(read).toHaveBeenLastCalledWith('eth_getBalance', [OWNER, 'latest'], 421614);
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xaa36a7' }] });
    expect(await code(p.request({ method: 'eth_getBalance', params: [OWNER, 'latest'] }))).toBe(4900);
  });


});

describe('announcing it (EIP-6963)', () => {
  const PROVIDER: ProtocolEmbeddedWalletProvider = {
    id: 'test',
    displayName: 'TEST wallet provider',
    test: true,
    capabilities: { export: true, recovery: true },
  };
  const WALLET: ProtocolEmbeddedWalletRecord = {
    address: ADDRESS,
    providerWalletId: 'testw_announce',
    provider: 'test',
    idempotencyKey: 'wallet:embedded:p1',
    createdAt: '2026-11-25T00:00:00.000Z',
    test: true,
    holdsKey: false,
  };


  it('hands the client the person’s wallet, which the owner’s provider needs to sign for it', () => {
    const given: unknown[] = [];
    announcedWallet(PROVIDER, { ...WALLET, providerWalletId: 'testw_given' }, 'INTAFACED wallet', (_provider, wallet) => {
      given.push(wallet);
      return client();
    });
    expect(given).toEqual([{ address: WALLET.address, providerWalletId: 'testw_given' }]);
  });

});
