import { useMemo, useSyncExternalStore } from 'react';
import { useEventListener, useTimeout } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { announce } from './embedded-provider';

/**
 * The person's own embedded wallet, offered to every room that looks for a browser wallet (EIP-6963): while the signed-in
 * person has one, this page answers `eip6963:requestProvider` with it, named "INTAFACED wallet" (TEST on a TEST
 * provider). Mounted once for the app, so a room that opens later finds it at once and a connected wallet comes back
 * without a prompt. svc-protocol is asked only for its record of the wallet, the same call the wallet room makes. The
 * provider's own code (announced-wallet.ts) loads only for a person who has a wallet, so no first page carries it.
 */

// The room that makes the wallet says so here, so the announcement follows without a reload.
let madeCount = 0;
const madeListeners = new Set<() => void>();
export function noteEmbeddedWalletMade(): void {
  madeCount += 1;
  for (const listener of madeListeners) listener();
}
const subscribeMade = (listener: () => void) => {
  madeListeners.add(listener);
  return () => madeListeners.delete(listener);
};
const readMade = () => madeCount;
type AnnouncedWallet = typeof import('./announced-wallet').announcedWallet;

export function EmbeddedWalletAnnouncer() {
  const { t } = embeddedWalletCopy.useCopy();
  const { api, userId } = useSession();
  const made = useSyncExternalStore(subscribeMade, readMade, readMade);
  const embedded = useMemo(() => createEmbeddedWalletApi(api), [api]);
  const status = useResource(
    (signal) => (userId ? embedded.status(signal) : Promise.resolve({ ok: true as const, data: null })),
    `embedded-wallet-announce:${userId ?? 'out'}:${made}`,
  );
  const read = status.resource.status === 'ready' ? status.resource.data : null;
  const provider = read?.provider ?? null;
  const wallet = read?.wallet ?? null;
  const name = provider?.test || wallet?.test ? t('announceNameTest') : t('announceName');
  const code = useResource<AnnouncedWallet | null>(
    () =>
      provider && wallet
        ? import('./announced-wallet').then(({ announcedWallet }) => ({ ok: true as const, data: announcedWallet }))
        : Promise.resolve({ ok: true as const, data: null }),
    `embedded-wallet-announce-code:${provider && wallet ? 'wallet' : 'none'}`,
  );
  const announcedWallet = code.resource.status === 'ready' ? code.resource.data : null;
  const announced = provider && wallet && announcedWallet ? announcedWallet(provider, wallet, name) : null;
  const target = typeof window === 'undefined' ? null : window;
  useEventListener(target, 'eip6963:requestProvider', () => {
    if (announced && target) announce(target, announced);
  });
  // A wallet announces itself once it is there too, for a room that asked before it was (EIP-6963).
  useTimeout(
    () => {
      if (announced && target) announce(target, announced);
    },
    announced ? 0 : null,
    announced,
  );
  return null;
}
