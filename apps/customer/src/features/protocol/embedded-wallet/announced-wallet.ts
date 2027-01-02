import type { ProtocolEmbeddedWalletProvider, ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import { embeddedProvider, EMBEDDED_WALLET_ICON, EMBEDDED_WALLET_RDNS, type Announced } from './embedded-provider';
import { onWalletLeaving } from './leaving';
import { embeddedWalletClient, type OwnerProviderWallet, type WalletWays } from './provider-client';
import { letSignByItself } from '../wallet/signs-by-itself';
import { markSignsOnly } from '../wallet/signs-only';

const providers = new Map<string, Announced>();
onWalletLeaving(() => providers.clear());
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
  } catch {}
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

export function announcedWallet(
  provider: ProtocolEmbeddedWalletProvider,
  wallet: ProtocolEmbeddedWalletRecord & Pick<OwnerProviderWallet, 'passkeys'>,
  name: string,
  makeClient = embeddedWalletClient,
  rdns = EMBEDDED_WALLET_RDNS,
  /** Who answers what lies on the chain, for a wallet that has no network of its own: one that opens with a passkey. */
  ...ways: WalletWays
): Announced | null {
  const key = `${provider.id}:${provider.test}:${wallet.providerWalletId}:${wallet.address.toLowerCase()}:${name}:${rdns}`;
  const kept = providers.get(key);
  if (kept) return kept;
  const { address, providerWalletId, credentialId, passkeys } = wallet;
  const client = makeClient(
    provider,
    { address, providerWalletId, ...(credentialId ? { credentialId } : {}), ...(passkeys ? { passkeys } : {}) },
    ...ways,
  );
  if (!client) return null;
  const walletId = wallet.providerWalletId;
  const made: Announced = {
    info: { uuid: crypto.randomUUID(), name, icon: EMBEDDED_WALLET_ICON, rdns },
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
  if (provider.noPasskey) letSignByItself(made.provider);
  if (client.signsOnly) markSignsOnly(made.provider);
  providers.set(key, made);
  return made;
}
