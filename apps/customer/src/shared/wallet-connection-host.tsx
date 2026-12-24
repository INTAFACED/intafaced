import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { useRunning } from './running';

export type WalletHostStopReason = 'unmount' | 'sign-out' | 'sign-in';

export interface WalletConnectionHostHandle {
  readonly id: number;
  readonly token: object;
  readonly onStop: (stop: (reason: WalletHostStopReason) => void) => void;
}

const Context = createContext<WalletConnectionHostHandle | null>(null);
let nextHostId = 1;

export const useWalletConnectionHost = (): WalletConnectionHostHandle | null => useContext(Context);

/**
 * Anchors a tab-scoped wallet connection above route boundaries without pulling wallet/protocol
 * code into the boot bundle. Any `<WalletProvider>` mounted underneath reuses the live connection
 * across SPA navigations for the same signed-in user (`ownerKey`), and drops/replaces it whenever
 * `ownerKey` changes (sign-out or switching accounts) or when this host unmounts.
 */
export function WalletConnectionHost({ ownerKey, children }: { ownerKey: string | null; children: ReactNode }) {
  const latestOwner = useRef(ownerKey);
  latestOwner.current = ownerKey;
  const state = useMemo(() => {
    const id = nextHostId++;
    const token = {};
    const stops = new Set<(reason: WalletHostStopReason) => void>();
    const handle: WalletConnectionHostHandle = {
      id,
      token,
      onStop: (stop) => {
        stops.add(stop);
      },
    };
    const runner = {
      start: () => undefined,
      stop: () => {
        const reason: WalletHostStopReason = latestOwner.current === ownerKey ? 'unmount' : ownerKey !== null ? 'sign-out' : 'sign-in';
        for (const stop of stops) stop(reason);
      },
    };
    return { handle, runner };
  }, [ownerKey]);
  useRunning(state.runner);
  return <Context.Provider value={state.handle}>{children}</Context.Provider>;
}
