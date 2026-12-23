import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAS_SPONSOR_UNSET, type ProtocolEmbeddedWalletProvider } from '@intafaced/contracts/protocol-embedded-wallet';
import { clientRefusal, embeddedRefusal } from './use-embedded-wallet';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { embeddedWalletClient, ownerProviderClient, testProviderClient } from './provider-client';
import { createEmbeddedWalletApi, type EmbeddedWalletApi } from './embedded-wallet-api';
import { walletMaker } from './make-wallet';
import type { ApiClient } from '../../../shared/api';

const { t } = embeddedWalletCopy.forLocale('en');
const TEST: ProtocolEmbeddedWalletProvider = {
  id: 'test',
  displayName: 'TEST wallet provider',
  test: true,
  capabilities: { export: true, recovery: true },
};
const failed = (code: string | undefined, message = '', reason: 'error' | 'unreachable' = 'error') =>
  ({ ok: false, reason, code, message }) as Parameters<typeof embeddedRefusal>[0];
const PASSKEY = { credentialId: 'Y3JlZA', publicKey: 'cHVi', algorithm: -7 as const };
const ASSERTION = { credentialId: 'Y3JlZA', clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA' };

describe('embedded wallet refusals', () => {
  it('#1 a blank provider setting refuses by its code; #7 the provider down names it in words', () => {
    expect(embeddedRefusal(failed('wallet.embedded_provider_unset'), null, t)).toEqual({
      variant: 'refused',
      title: 'No wallet provider is set',
      body: 'No embedded-wallet provider is set, so no wallet can be made. Nothing was made.',
      reference: 'wallet.embedded_provider_unset',
    });
    const down = embeddedRefusal(failed('wallet.embedded_provider_down'), TEST, t);
    expect(down.variant).toBe('unreachable');
    expect(down.body).toBe('TEST wallet provider is not answering. Nothing was made, signed or sent. Try again in a moment.');
    expect(clientRefusal('down', TEST, t, true)).toMatchObject({ body: down.body, reference: 'wallet.embedded_provider_down' });
    const lost = clientRefusal('down', TEST, t);
    expect(lost).toMatchObject({ variant: 'unreachable', reference: 'wallet.embedded_provider_down' });
    expect(lost.body).toBe(
      'TEST wallet provider stopped answering after your passkey, so whether it signed or sent anything is not known. Check your wallet before you try again.',
    );
  });

  it('#11083 a provider over its signing limit is named as such, not as a refused passkey', () => {
    expect(clientRefusal('busy', TEST, t)).toEqual({
      variant: 'unreachable',
      title: 'Your wallet provider is at its signing limit',
      body: 'TEST wallet provider has reached its signing limit, which you cannot fix from here. Nothing was signed or sent. Try again later.',
      reference: 'wallet.embedded_provider_busy',
    });
  });
});

// Catches: a wallet that our service made after the app stopped waiting, told as "Nothing was made" (seen on the beta, #16713).
describe('#16713 the answer to making a wallet is lost', () => {
  afterEach(() => void vi.useRealTimers());
  const WALLET = {
    address: '0x1111111111111111111111111111111111111111',
    providerWalletId: 'w-1',
    provider: 'test' as const,
    idempotencyKey: 'wallet:TEST-person',
    createdAt: '2026-12-23T03:58:56.000Z',
    test: true,
    holdsKey: false as const,
  };
  const gasSponsor = { set: false as const, code: GAS_SPONSOR_UNSET };
  function service(madeAfterMs: number) {
    vi.useFakeTimers();
    const passkeys: unknown[] = [];
    let madeAt = Infinity;
    const embedded: Pick<EmbeddedWalletApi, 'status' | 'create'> = {
      status: async () => ({ ok: true, data: { provider: TEST, wallet: Date.now() >= madeAt ? WALLET : null, gasSponsor } }),
      create: async (passkey) => {
        passkeys.push(passkey);
        madeAt = Math.min(madeAt, Date.now() + madeAfterMs);
        return { ok: false, reason: 'uncertain', message: 'No answer' };
      },
    };
    const make = walletMaker(() => ownerProviderClient({ create: async () => ({ ok: true, data: PASSKEY }) }));
    const press = async () => {
      const result = make(embedded);
      await vi.advanceTimersByTimeAsync(40_000);
      return result;
    };
    return { press, passkeys };
  }

  it('finds the wallet our service made in the meantime, and carries on with it', async () => {
    const { press, passkeys } = service(12_000);
    expect(await press()).toEqual({ status: 'made', wallet: WALLET, provider: TEST, before: false });
    expect(passkeys).toEqual([PASSKEY]);
  });

  it('says it does not know while no wallet shows, and the next press takes the one that was made', async () => {
    const { press, passkeys } = service(60_000);
    const first = await press();
    if (first.status !== 'refused') throw new Error(`expected no answer, got ${first.status}`);
    const said = embeddedRefusal(first.failure, first.provider, t);
    expect(said).toMatchObject({ variant: 'unreachable', title: 'We can’t tell if your wallet was made' });
    expect(said.body).not.toMatch(/nothing was made/i);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await press()).toEqual({ status: 'made', wallet: WALLET, provider: TEST, before: false });
    expect(passkeys).toEqual([PASSKEY]);
  });
});

describe('the TEST provider client', () => {
  it('the owner’s provider makes the passkey; sending, export and a second passkey stay unsupported', async () => {
    const OWNER: ProtocolEmbeddedWalletProvider = {
      id: 'turnkey',
      displayName: 'your wallet provider',
      test: false,
      capabilities: { export: false, recovery: false },
    };
    expect(embeddedWalletClient(OWNER)).not.toBeNull();
    expect(embeddedWalletClient({ ...OWNER, test: true })).toBeNull();
    const made = { ok: true as const, data: PASSKEY };
    const client = ownerProviderClient({ create: async () => made });
    expect(await client.createPasskey()).toBe(made);
    const tx = { chainId: 1, to: '0x0', data: '0x', value: '0x0', nonce: 0 };
    for (const result of [await client.exportKey('w'), await client.addRecoveryPasskey('w'), await client.sendTransaction('w', tx)])
      expect(result).toEqual({ ok: false, failure: 'unsupported' });
    expect(await client.read('eth_chainId', [], 421614)).toBeNull();
  });

  // Catches: a wallet made at the owner's provider whose client reads nothing, so Wallet, Money and Home show its balances unread; the client's read returns unknown, so types pass it.
  it('#15498 a wallet made at the owner’s provider reads its chain through our node; a node error or refusal reads as nothing', async () => {
    const OWNER: ProtocolEmbeddedWalletProvider = {
      id: 'turnkey',
      displayName: 'your wallet provider',
      test: false,
      capabilities: { export: false, recovery: false },
    };
    const address = '0x1111111111111111111111111111111111111111';
    const asked: unknown[] = [];
    const answers: unknown[] = [
      { ok: true, data: { chainId: 421614, result: '0x2386f26fc10000', error: null } },
      { ok: true, data: { chainId: 421614, result: null, error: { code: 3, message: 'execution reverted' } } },
      { ok: false, reason: 'error', code: 'wallet.node_unset', message: '' },
    ];
    const call = async (record: { name: string }, input: unknown) => {
      asked.push([record.name, input]);
      return answers.shift();
    };
    const api = { call } as Pick<ApiClient, 'call'>;
    const client = embeddedWalletClient(OWNER, { address, providerWalletId: 'org/w' }, createEmbeddedWalletApi(api).read);
    expect(await client?.read('eth_getBalance', [address, 'latest'], 421614)).toBe('0x2386f26fc10000');
    expect(asked).toEqual([['protocol.embeddedWallet.read', { chainId: 421614, method: 'eth_getBalance', params: [address, 'latest'] }]]);
    expect(await client?.read('eth_call', [{ to: address, data: '0x' }, 'latest'], 421614)).toBeNull();
    expect(await client?.read('eth_chainId', [], 421614)).toBeNull();
  });

  it('planted faults: a passkey that does not pass, a provider that does not answer or refuses, signs nothing', async () => {
    const calls: string[] = [];
    const record = (status: number, body: unknown) => async (path: string) => {
      calls.push(path);
      return path === 'challenge' ? { status: 200, body: { challenge: 'Y2g', allowCredentials: [] } } : { status, body };
    };
    const noPasskey = testProviderClient({ post: record(200, {}), assert: async () => ({ ok: false, failure: 'passkey' }) });
    expect(await noPasskey.signMessage('w1', 'm')).toEqual({ ok: false, failure: 'passkey' });
    expect(calls).toEqual(['challenge']);
    const down = testProviderClient({ post: async () => null, assert: async () => ({ ok: true, data: ASSERTION }) });
    expect(await down.signMessage('w1', 'm')).toEqual({ ok: false, failure: 'down', nothingSent: true });
    const unreachable = testProviderClient({
      post: record(502, { error: 'provider_unreachable' }),
      assert: async () => ({ ok: true, data: ASSERTION }),
    });
    expect(await unreachable.exportKey('w1')).toEqual({ ok: false, failure: 'down' });
    const refused = testProviderClient({
      post: record(403, { error: 'assertion_invalid' }),
      assert: async () => ({ ok: true, data: ASSERTION }),
    });
    expect(await refused.signMessage('w1', 'm')).toEqual({ ok: false, failure: 'refused' });
  });

  it('J-dex-protocol-08 #9 an export the provider already gave out fails spent, before any passkey prompt or with no key', async () => {
    let prompts = 0;
    const assert = async () => {
      prompts += 1;
      return { ok: true as const, data: ASSERTION };
    };
    const spent = { status: 410, body: { error: 'export_spent', exportedAt: '2026-11-10T00:00:00.000Z' } };
    const atChallenge = testProviderClient({ post: async () => spent, assert });
    expect(await atChallenge.exportKey('w1')).toEqual({ ok: false, failure: 'spent' });
    expect(prompts).toBe(0);
    const atExport = testProviderClient({
      post: async (path) => (path === 'challenge' ? { status: 200, body: { challenge: 'Y2g', allowCredentials: [] } } : spent),
      assert,
    });
    expect(await atExport.exportKey('w1')).toEqual({ ok: false, failure: 'spent' });
    const other = testProviderClient({ post: async () => ({ status: 410, body: { error: 'gone' } }), assert });
    expect(await other.exportKey('w1')).toEqual({ ok: false, failure: 'refused' });
    expect(clientRefusal('spent', TEST, t)).toEqual({
      variant: 'refused',
      title: 'This key was already exported',
      body: 'TEST wallet provider shows your key only once, and it was already shown. No key was shown or sent this time.',
      reference: 'wallet.export_spent',
    });
  });
});
