import { useSyncExternalStore } from 'react';
import { useEventListener, useTimeout } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { forgetAllEmbeddedWalletStatuses, readSharedEmbeddedStatus } from './embedded-wallet-api';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { announce } from './embedded-provider';

let madeCount = 0;
const madeListeners = new Set<() => void>();
export function noteEmbeddedWalletMade(): void {
  forgetAllEmbeddedWalletStatuses();
  madeCount += 1;
  for (const listener of madeListeners) listener();
}
const subscribeMade = (listener: () => void) => {
  madeListeners.add(listener);
  return () => madeListeners.delete(listener);
};
const readMade = () => madeCount;
/** Without an answer the person's own wallet would be missing until they load the page again. */
const askAgainMs = (_failure: unknown, attempt: number) => (attempt < 12 ? 5_000 : null);
type AnnouncedWallet = typeof import('./announced-wallet').announcedWallet;

export function EmbeddedWalletAnnouncer() {
  const { t } = embeddedWalletCopy.useCopy();
  const { api, userId } = useSession();
  const made = useSyncExternalStore(subscribeMade, readMade, readMade);
  const status = useResource(
    (signal) => (userId ? readSharedEmbeddedStatus(api, signal) : Promise.resolve({ ok: true as const, data: null })),
    `embedded-wallet-announce:${userId ?? 'out'}:${made}`,
    askAgainMs,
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
    askAgainMs,
  );
  const announcedWallet = code.resource.status === 'ready' ? code.resource.data : null;
  const announced = provider && wallet && announcedWallet ? announcedWallet(provider, wallet, name) : null;
  const target = typeof window === 'undefined' ? null : window;
  useEventListener(target, 'eip6963:requestProvider', () => {
    if (announced && target) announce(target, announced);
  });
  useTimeout(
    () => {
      if (announced && target) announce(target, announced);
    },
    announced ? 0 : null,
    announced,
  );
  return null;
}
