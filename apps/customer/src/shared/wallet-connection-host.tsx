import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useRunning } from './running';

export interface WalletConnectionHostHandle {
  readonly token: object;
  readonly onStop: (stop: () => void) => void;
}

const Context = createContext<WalletConnectionHostHandle | null>(null);

export const useWalletConnectionHost = (): WalletConnectionHostHandle | null => useContext(Context);

/**
 * Anchors a tab-scoped wallet connection above route boundaries without pulling wallet/protocol
 * code into the boot bundle. Any `<WalletProvider>` mounted underneath reuses the live connection
 * across SPA navigations, and all listeners tear down when this host unmounts.
 */
export function WalletConnectionHost({ children }: { children: ReactNode }) {
  const state = useMemo(() => {
    const token = {};
    const stops = new Set<() => void>();
    const handle: WalletConnectionHostHandle = {
      token,
      onStop: (stop) => {
        stops.add(stop);
      },
    };
    const runner = {
      start: () => undefined,
      stop: () => {
        for (const stop of stops) stop();
      },
    };
    return { handle, runner };
  }, []);
  useRunning(state.runner);
  return <Context.Provider value={state.handle}>{children}</Context.Provider>;
}
