import { describe, expect, it } from 'vitest';
import type { ProtocolEmbeddedWalletProvider } from '@intafaced/contracts/protocol-embedded-wallet';
import { clientRefusal } from './use-embedded-wallet';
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
const PASSKEY = { credentialId: 'Y3JlZA', publicKey: 'cHVi', algorithm: -7 as const };
const ASSERTION = { credentialId: 'Y3JlZA', clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA' };

describe('embedded wallet refusals', () => {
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
});
