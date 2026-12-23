import type {
  EmbeddedWalletPasskey,
  ProtocolEmbeddedWalletProvider,
  ProtocolEmbeddedWalletRecord,
} from '@intafaced/contracts/protocol-embedded-wallet';
import type { ApiResult } from '../../../shared/api';
import type { EmbeddedWalletApi } from './embedded-wallet-api';
import { embeddedWalletClient, type ClientFailure, type EmbeddedWalletClient } from './provider-client';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
export type WalletMade =
  | { status: 'made'; wallet: ProtocolEmbeddedWalletRecord; provider: ProtocolEmbeddedWalletProvider | null; before: boolean }
  /** Our service, or the service that keeps the wallet, said no. */
  | { status: 'refused'; failure: Failed; provider: ProtocolEmbeddedWalletProvider | null }
  /** The passkey for the wallet wasn't made. */
  | { status: 'no_passkey'; failure: ClientFailure; provider: ProtocolEmbeddedWalletProvider; nothingSent?: true };

export const codeOf = (failure: Failed): string | undefined => failure.code ?? /^([a-z_]+\.[a-z_.]+):/.exec(failure.message ?? '')?.[1];
const refusal = (code: string): Failed => ({ ok: false, reason: 'error', message: `${code}:`, code });

/**
 * Makes a person's one wallet: a passkey of theirs first, then the wallet that only it opens. A passkey whose wallet wasn't made is kept
 * for the next try, so that nobody collects passkeys that open nothing.
 */
export function walletMaker(clientOf: (provider: ProtocolEmbeddedWalletProvider) => EmbeddedWalletClient | null = embeddedWalletClient) {
  let passkey: EmbeddedWalletPasskey | null = null;
  return async function make(embedded: Pick<EmbeddedWalletApi, 'status' | 'create'>): Promise<WalletMade> {
    const now = await embedded.status();
    if (!now.ok) return { status: 'refused', failure: now, provider: null };
    const { wallet, provider } = now.data;
    if (wallet) return { status: 'made', wallet, provider, before: true };
    if (!provider) return { status: 'refused', failure: refusal('wallet.embedded_provider_unset'), provider };
    const client = clientOf(provider);
    if (!client) return { status: 'refused', failure: refusal('wallet.embedded_provider_unwired'), provider };
    if (!passkey) {
      const fresh = await client.createPasskey();
      if (!fresh.ok)
        return { status: 'no_passkey', failure: fresh.failure, provider, ...(fresh.nothingSent ? { nothingSent: fresh.nothingSent } : {}) };
      passkey = fresh.data;
    }
    const made = await embedded.create(passkey);
    if (!made.ok) {
      if (codeOf(made) === 'wallet.embedded_wallet_mismatch') passkey = null;
      return { status: 'refused', failure: made, provider };
    }
    passkey = null;
    const kept = await embedded.status();
    const same = kept.ok && kept.data.wallet?.address === made.data.wallet.address;
    return { status: 'made', wallet: made.data.wallet, provider: same ? kept.data.provider : null, before: false };
  };
}
