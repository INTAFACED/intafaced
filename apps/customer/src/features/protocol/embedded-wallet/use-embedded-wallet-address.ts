import { useMemo } from 'react';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createEmbeddedWalletApi } from './embedded-wallet-api';

export function useEmbeddedWalletStatus() {
  const { api, userId } = useSession();
  const embedded = useMemo(() => createEmbeddedWalletApi(api), [api]);
  return useResource(
    (signal) => (userId ? embedded.status(signal) : Promise.resolve({ ok: true as const, data: null })),
    `embedded-wallet-address:${userId ?? 'out'}`,
  );
}

export function useEmbeddedWalletAddress(): string | null {
  const { resource } = useEmbeddedWalletStatus();
  const address = resource.status === 'ready' ? resource.data?.wallet?.address : null;
  return address ? address.toLowerCase() : null;
}
