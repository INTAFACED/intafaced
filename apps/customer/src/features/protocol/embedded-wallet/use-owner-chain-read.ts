import { useMemo } from 'react';
import { useSession } from '../../session';
import { useWallet } from '../wallet/WalletProvider';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import type { ReadMethod } from '../wallet/WalletProvider';
import { embeddedWalletClient, type EmbeddedWalletClient } from './provider-client';
import { useEmbeddedWalletStatus } from './use-embedded-wallet-address';

export type OwnerChainRead = (method: ReadMethod, params: unknown[]) => Promise<unknown>;

export interface OwnerReader {
  via: 'connected' | 'embedded' | 'none';
  read: OwnerChainRead;
}

const nobody: OwnerChainRead = async () => null;

function ownerReader(
  owner: string,
  chainId: number,
  connected: { address: string | null; chainId: number | null; read: OwnerChainRead },
  embedded: { status: 'loading' } | { status: 'known'; address: string | null; client: EmbeddedWalletClient | null },
): OwnerReader | null {
  const mine = (address: string | null) => address !== null && address.toLowerCase() === owner.toLowerCase();
  const answersForThisChain = connected.chainId === chainId;
  if (mine(connected.address) && answersForThisChain) return { via: 'connected', read: connected.read };
  if (embedded.status === 'loading') return null;
  const client = embedded.client;
  if (client && mine(embedded.address)) return { via: 'embedded', read: (method, params) => client.read(method, params, chainId) };
  return { via: 'none', read: nobody };
}

export function useOwnerReader(owner: string, chainId: number): OwnerReader | null {
  const wallet = useWallet();
  const { api } = useSession();
  const node = useMemo(() => createEmbeddedWalletApi(api).read, [api]);
  const { resource } = useEmbeddedWalletStatus();
  if (resource.status === 'loading') return ownerReader(owner, chainId, wallet, { status: 'loading' });
  const status = resource.status === 'ready' ? resource.data : null;
  const made = status?.wallet ?? null;
  const provider = status?.provider ?? null;
  const client = made && provider?.id === made.provider ? embeddedWalletClient(provider, made, node) : null;
  return ownerReader(owner, chainId, wallet, { status: 'known', address: made?.address ?? null, client });
}
