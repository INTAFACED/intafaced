import type { ProtocolEmbeddedWalletProvider, ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import { embeddedProvider, EMBEDDED_WALLET_ICON, EMBEDDED_WALLET_RDNS, type Announced } from './embedded-provider';
import { embeddedWalletClient } from './provider-client';

/**
 * The announcement of the person's embedded wallet (EmbeddedWalletAnnouncer), in a file of its own: it carries the
 * provider's signing client and its curve and hashing code, which the announcer loads only once svc-protocol says the
 * signed-in person has a wallet, never with the app's first page.
 */

// One provider per wallet for the page's life, so its chain and its connection carry across rooms.
const providers = new Map<string, Announced>();
const connectedKey = (walletId: string) => `if.embedded-wallet.connected.${walletId}`;
function wasConnected(walletId: string): boolean {
  try {
    return sessionStorage.getItem(connectedKey(walletId)) === '1';
  } catch {
    return false;
  }
}
function rememberConnected(walletId: string): void {
  try {
    sessionStorage.setItem(connectedKey(walletId), '1');
  } catch {
    /* blocked storage: the page keeps it */
  }
}
const chainKey = (walletId: string) => `if.embedded-wallet.chain.${walletId}`;
function keptChain(walletId: string): number | undefined {
  try {
    const kept = Number(sessionStorage.getItem(chainKey(walletId)));
    return Number.isSafeInteger(kept) && kept > 0 ? kept : undefined;
  } catch {
    return undefined;
  }
}
function rememberChain(walletId: string, chainId: number): void {
  try {
    sessionStorage.setItem(chainKey(walletId), String(chainId));
  } catch {
    return;
  }
}

/** The announcement for this wallet, or null when the page has no client that can reach its provider. */
export function announcedWallet(
  provider: ProtocolEmbeddedWalletProvider,
  wallet: ProtocolEmbeddedWalletRecord,
  name: string,
  makeClient = embeddedWalletClient,
): Announced | null {
  const key = `${provider.id}:${provider.test}:${wallet.providerWalletId}:${wallet.address.toLowerCase()}:${name}`;
  const kept = providers.get(key);
  if (kept) return kept;
  // The owner's provider signs only for the wallet it is given (its sub-organisation and address): without it, every
  // signature the page asks for is refused.
  const client = makeClient(provider, { address: wallet.address, providerWalletId: wallet.providerWalletId });
  if (!client) return null;
  const walletId = wallet.providerWalletId;
  const made: Announced = {
    info: { uuid: crypto.randomUUID(), name, icon: EMBEDDED_WALLET_ICON, rdns: EMBEDDED_WALLET_RDNS },
    provider: embeddedProvider({
      client,
      walletId,
      address: wallet.address,
      chainId: keptChain(walletId),
      authorised: wasConnected(walletId),
      onAuthorised: () => rememberConnected(walletId),
      onChain: (chainId) => rememberChain(walletId, chainId),
    }),
  };
  providers.set(key, made);
  return made;
}
