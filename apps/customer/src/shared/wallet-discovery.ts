import { useEffect, useState } from 'react';
import { discoverWallets, type DiscoveredWallet } from './eip1193';

export function useDiscoveredWallets(enabled = true): { wallets: DiscoveredWallet[]; discovered: boolean } {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [discovered, setDiscovered] = useState(!enabled);
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setDiscovered(true);
      return;
    }
    const stop = discoverWallets(window, setWallets);
    if (document.readyState === 'complete') {
      setDiscovered(true);
      return stop;
    }
    const loaded = () => setDiscovered(true);
    window.addEventListener('load', loaded, { once: true });
    return () => {
      window.removeEventListener('load', loaded);
      stop();
    };
  }, [enabled]);
  return { wallets, discovered };
}
