/**
 * The browser wallets this page can see (EIP-6963), kept in step with a room so the room writes no effect of its own
 * (garden/no-effect-in-product). `discovered` turns true once every wallet the page will see has answered: the request is
 * made at once, and a page still loading is waited for, since a wallet announces itself only once the page has loaded.
 * `enabled: false` looks for none and is discovered at once.
 */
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
