import { useEmbeddedWalletAddress } from '../embedded-wallet/use-embedded-wallet-address';
import { useWallet } from './WalletProvider';

export type WalletSource = 'browser' | 'made';

export interface WalletAddress {
  address: string | null;
  source: WalletSource | null;
  readable: boolean;
}

export function useWalletAddress(): WalletAddress {
  const wallet = useWallet();
  const made = useEmbeddedWalletAddress();
  if (wallet.status === 'connected' && wallet.address && wallet.connected)
    return { address: wallet.address, source: 'browser', readable: wallet.guard?.ok !== false };
  if (made) return { address: made, source: 'made', readable: true };
  return { address: null, source: null, readable: false };
}
