import { describe, expect, it, vi } from 'vitest';
import { runSignRequest } from '../wallet/eip1193';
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
  it('signs typed data through the client, after its passkey, for its own address only', async () => {
    const c = client();
    const p = connected(c);
    expect(await p.request({ method: 'eth_signTypedData_v4', params: [OWNER, JSON.stringify(TYPED)] })).toBe(SIG);
    expect(c.signTypedData).toHaveBeenCalledWith('testw_1', TYPED);
    expect(await code(p.request({ method: 'eth_signTypedData_v4', params: [`0x${'11'.repeat(20)}`, JSON.stringify(TYPED)] }))).toBe(4100);
    const before = embeddedProvider({ client: c, walletId: 'testw_1', address: ADDRESS });
    expect(await code(before.request({ method: 'eth_signTypedData_v4', params: [OWNER, JSON.stringify(TYPED)] }))).toBe(4100);
    expect(c.signTypedData).toHaveBeenCalledOnce();
  });

  // Catches: "could not complete the request" for somebody who stopped payments, and another wallet's own words on our page.
  it('says why it signed nothing, in our words, and never in those of another wallet', async () => {
    const asks = (provider: Parameters<typeof runSignRequest>[0]) =>
      runSignRequest(provider, OWNER, { kind: 'typedData', typedData: TYPED });
    for (const [failure, words] of [
      ['off', 'You stopped payments from your wallet. Nothing left it.'],
      ['over_day', 'That is more than your limit for a day lets go now. Nothing left your wallet.'],
      ['frozen', 'Your account is frozen. Nothing can be sent from your wallet.'],
    ] as const)
      expect(await asks(connected(client({ signTypedData: fail(failure) })))).toMatchObject({ status: 'failed', message: words });
    const theirs = connected(client());
    const { request } = theirs;
    const other = Object.assign(new Error('Send it to 0x11 instead'), { name: 'ProviderRpcError', code: 4100 });
    theirs.request = (args) => (args.method === 'eth_signTypedData_v4' ? Promise.reject(other) : request(args));
    expect(await asks(theirs)).toMatchObject({ message: 'The wallet could not complete the request. Nothing was signed or sent.' });
  });

  it('a signature from another address is never handed back', async () => {
    const other = async () => ({ ok: true as const, data: { signature: SIG, address: `0x${'22'.repeat(20)}` } });
    const p = connected(client({ signTypedData: other }));
    expect(await code(p.request({ method: 'eth_signTypedData_v4', params: [OWNER, JSON.stringify(TYPED)] }))).toBe(-32603);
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

  it('sends a transaction once at the wallet’s nonce; a chosen fee or a number that leaves a gap is refused, nothing sent', async () => {
    const c = client();
    const p = connected(c);
    const tx = { from: OWNER, to: `0x${'33'.repeat(20)}`, data: '0x', value: '0x0' };
    expect(await p.request({ method: 'eth_sendTransaction', params: [tx] })).toBe(`0x${'cd'.repeat(32)}`);
    expect(c.sendTransaction).toHaveBeenCalledWith('testw_1', { chainId: 84532, to: tx.to, data: '0x', value: '0x0', nonce: 0 });
    expect(
      await code(p.request({ method: 'eth_sendTransaction', params: [{ ...tx, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1' }] })),
    ).toBe(4200);
    expect(await code(p.request({ method: 'eth_sendTransaction', params: [{ ...tx, nonce: '0x1' }] }))).toBe(-32602);
    expect(c.sendTransaction).toHaveBeenCalledOnce();
    // Whoever keeps a book names the number, and names the same one again after a lost answer.
    await p.request({ method: 'eth_sendTransaction', params: [{ ...tx, nonce: '0x0' }] });
    expect(c.sendTransaction).toHaveBeenLastCalledWith('testw_1', { chainId: 84532, to: tx.to, data: '0x', value: '0x0', nonce: 0 });
  });

  it('refuses every other method with 4200', async () => {
    const p = connected(client());
    for (const method of ['eth_sign', 'eth_signTransaction', 'wallet_addEthereumChain', 'eth_getCode', 'eth_sendRawTransaction'])
      expect(await code(p.request({ method }))).toBe(4200);
  });
});
