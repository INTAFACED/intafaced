import {
  PROTOCOL_EMBEDDED_WALLET_REFUSALS,
  type EmbeddedWalletPasskey,
  type ProtocolEmbeddedWalletProvider,
  type ProtocolEmbeddedWalletRecord,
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
/** The answer to a make was lost, so the wallet may exist all the same. A refusal that our service names is an answer. */
export const answerLost = (failure: Failed): boolean =>
  failure.reason === 'uncertain' && !(PROTOCOL_EMBEDDED_WALLET_REFUSALS as readonly string[]).includes(codeOf(failure) ?? '');
const refusal = (code: string): Failed => ({ ok: false, reason: 'error', message: `${code}:`, code });

const LOOK_FOR_MS = 30_000;
const LOOK_EVERY_MS = 2_000;
/** Looks for the wallet of a make whose answer was lost: our service may still be making it when the app has stopped waiting. */
async function madeAnyway(embedded: Pick<EmbeddedWalletApi, 'status'>) {
  for (const until = Date.now() + LOOK_FOR_MS; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS))) {
    const now = await embedded.status();
    if (now.ok && now.data.wallet) return { wallet: now.data.wallet, provider: now.data.provider };
  }
  return null;
}

/**
 * Makes a person's one wallet: a passkey of theirs first, then the wallet that only it opens. A passkey whose wallet wasn't made is kept
 * for the next try, so that nobody collects passkeys that open nothing.
 */
export function walletMaker(clientOf: (provider: ProtocolEmbeddedWalletProvider) => EmbeddedWalletClient | null = embeddedWalletClient) {
  let passkey: EmbeddedWalletPasskey | null = null;
  let lost: Failed | null = null;
  return async function make(embedded: Pick<EmbeddedWalletApi, 'status' | 'create'>): Promise<WalletMade> {
    const now = await embedded.status();
    if (!now.ok) return { status: 'refused', failure: lost ?? now, provider: null };
    const { wallet, provider } = now.data;
    if (wallet) return { status: 'made', wallet, provider, before: lost === null };
    if (!provider) return { status: 'refused', failure: refusal('wallet.embedded_provider_unset'), provider };
    const client = clientOf(provider);
    if (!client) return { status: 'refused', failure: refusal('wallet.embedded_provider_unwired'), provider };
    if (!passkey && !provider.noPasskey) {
      const fresh = await client.createPasskey();
      if (!fresh.ok)
        return { status: 'no_passkey', failure: fresh.failure, provider, ...(fresh.nothingSent ? { nothingSent: fresh.nothingSent } : {}) };
      passkey = fresh.data;
    }
    const made = await embedded.create(passkey ?? undefined);
    if (!made.ok) {
      if (codeOf(made) === 'wallet.embedded_wallet_mismatch') passkey = null;
      lost = answerLost(made) ? made : null;
      const found = lost ? await madeAnyway(embedded) : null;
      if (found) return { status: 'made', ...found, before: false };
      return { status: 'refused', failure: made, provider };
    }
    passkey = null;
    const kept = await embedded.status();
    const same = kept.ok && kept.data.wallet?.address === made.data.wallet.address;
    return { status: 'made', wallet: made.data.wallet, provider: same ? kept.data.provider : null, before: false };
  };
}
