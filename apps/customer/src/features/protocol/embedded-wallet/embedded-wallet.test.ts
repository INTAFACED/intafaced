import { describe, expect, it } from 'vitest';
import type { ProtocolEmbeddedWalletProvider } from '@intafaced/contracts/protocol-embedded-wallet';
import { clientRefusal, embeddedRefusal } from './use-embedded-wallet';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { embeddedWalletClient, ownerProviderClient, testProviderClient } from './provider-client';

/** J-wallet-22: the room's refusals name the provider in words; the TEST client never acts without the person's passkey. */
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
    // Down before the passkey: nothing was signed or sent, in the same words.
    expect(clientRefusal('down', TEST, t, true)).toMatchObject({ body: down.body, reference: 'wallet.embedded_provider_down' });
    // Down after it, the provider's answer lost: never said to have done nothing.
    const lost = clientRefusal('down', TEST, t);
    expect(lost).toMatchObject({ variant: 'unreachable', reference: 'wallet.embedded_provider_down' });
    expect(lost.body).toBe(
      'TEST wallet provider stopped answering after your passkey, so whether it signed or sent anything is not known. Check your wallet before you try again.',
    );
  });

  it('#1 a blocked region names its reason', () => {
    const r = embeddedRefusal(failed('denied.region_blocked', 'TEST region, not served at launch'), TEST, t);
    expect(r).toMatchObject({ title: 'Not available in your region', reference: 'denied.region_blocked' });
    expect(r.body).toContain('TEST region, not served at launch');
  });

  it('#6 a device whose passkey check does not pass is told it cannot sign', () => {
    expect(clientRefusal('passkey', TEST, t).title).toBe('Your passkey check did not pass');
    expect(clientRefusal('refused', TEST, t).body).toBe(
      'TEST wallet provider did not accept the passkey check. Nothing was signed or sent.',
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

describe('the TEST provider client', () => {
  it('is used only for the labelled TEST provider; an unwired provider has no client', () => {
    expect(embeddedWalletClient(TEST)).not.toBeNull();
    expect(embeddedWalletClient({ ...TEST, test: false })).toBeNull();
    expect(embeddedWalletClient({ ...TEST, id: 'privy', test: false })).toBeNull();
    expect(embeddedWalletClient(null)).toBeNull();
  });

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

  it('signs only after the passkey answers the provider’s challenge for that exact message', async () => {
    const calls: Array<[string, unknown]> = [];
    const client = testProviderClient({
      post: async (path, body) => {
        calls.push([path, body]);
        if (path === 'challenge') return { status: 200, body: { challenge: 'Y2g', allowCredentials: ['Y3JlZA'] } };
        return { status: 200, body: { signature: '0xsig', address: '0xabc' } };
      },
      assert: async (challenge, allow) => {
        expect([challenge, allow]).toEqual(['Y2g', ['Y3JlZA']]);
        return { ok: true, data: ASSERTION };
      },
    });
    expect(await client.signMessage('w1', 'hello')).toEqual({ ok: true, data: { signature: '0xsig', address: '0xabc' } });
    expect(calls).toEqual([
      ['challenge', { walletId: 'w1', action: 'sign', payload: { message: 'hello' } }],
      ['sign', { walletId: 'w1', payload: { message: 'hello' }, challenge: 'Y2g', assertion: ASSERTION }],
    ]);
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
    // No answer to the challenge: the provider was never asked to sign, so nothing was.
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
    // A second tab's challenge issued before the first export: the passkey answers and the provider still gives no key.
    const atExport = testProviderClient({
      post: async (path) => (path === 'challenge' ? { status: 200, body: { challenge: 'Y2g', allowCredentials: [] } } : spent),
      assert,
    });
    expect(await atExport.exportKey('w1')).toEqual({ ok: false, failure: 'spent' });
    // A 410 that is not the provider's spent answer stays a plain refusal.
    const other = testProviderClient({ post: async () => ({ status: 410, body: { error: 'gone' } }), assert });
    expect(await other.exportKey('w1')).toEqual({ ok: false, failure: 'refused' });
    expect(clientRefusal('spent', TEST, t)).toEqual({
      variant: 'refused',
      title: 'This key was already exported',
      body: 'TEST wallet provider shows your key only once, and it was already shown. No key was shown or sent this time.',
      reference: 'wallet.export_spent',
    });
  });

  it('a recovery passkey is made on this device and approved with the bound passkey', async () => {
    const calls: Array<[string, unknown]> = [];
    const client = testProviderClient({
      create: async () => ({ ok: true, data: PASSKEY }),
      assert: async () => ({ ok: true, data: ASSERTION }),
      post: async (path, body) => {
        calls.push([path, body]);
        return path === 'challenge'
          ? { status: 200, body: { challenge: 'Y2g', allowCredentials: ['b2xk'] } }
          : { status: 200, body: { added: true, passkeys: 2 } };
      },
    });
    expect(await client.addRecoveryPasskey('w1')).toEqual({ ok: true, data: { added: true, passkeys: 2 } });
    expect(calls[0]).toEqual(['challenge', { walletId: 'w1', action: 'recovery', payload: { passkey: PASSKEY } }]);
  });
});
