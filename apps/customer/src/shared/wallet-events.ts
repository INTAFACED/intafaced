/**
 * A connected wallet's own events (EIP-1193 `accountsChanged`, `chainChanged`), kept in step with a room so the room writes
 * no effect of its own (garden/no-effect-in-product). Listens on `provider` while it is set and has `on`; the latest
 * handlers run, so a room passes fresh closures every render and nothing is subscribed again for it.
 */
import { useEffect, useRef } from 'react';
import type { Eip1193Provider } from './eip1193';

export type WalletEventHandlers = {
  accountsChanged?: (accounts: unknown) => void;
  chainChanged?: (chain: unknown) => void;
};

export function useWalletEvents(provider: Eip1193Provider | null | undefined, handlers: WalletEventHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!provider?.on) return;
    const onAccounts = (accounts: unknown) => latest.current.accountsChanged?.(accounts);
    const onChain = (chain: unknown) => latest.current.chainChanged?.(chain);
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    };
  }, [provider]);
}
