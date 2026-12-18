import { createContext, useContext, useId, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { reloadAllVenueReads } from './shared-read';

// One desk shows a venue outage once: every panel whose read failed with venue_down asks for the line,
// and only the first that asked draws it (#16141).
type OutageStore = {
  readonly retry: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly owner: () => string | null;
  readonly claim: (id: string) => () => void;
};

function outageStore(retry: () => void): OutageStore {
  const queue: string[] = [];
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  return {
    retry,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    owner: () => queue[0] ?? null,
    claim: (id) => {
      queue.push(id);
      if (queue[0] === id) tell();
      return () => {
        const at = queue.indexOf(id);
        if (at < 0) return;
        queue.splice(at, 1);
        if (at === 0) tell();
      };
    },
  };
}

const OutageContext = createContext<OutageStore | null>(null);
const NO_OWNER = () => null;
const NO_SUBSCRIBE = () => () => undefined;

export function VenueOutageProvider({ children, retry = reloadAllVenueReads }: { children: ReactNode; retry?: () => void }) {
  const [store] = useState(() => outageStore(retry));
  return <OutageContext.Provider value={store}>{children}</OutageContext.Provider>;
}

/** Whether this panel draws the outage line, and the desk's one way to read the venue again. */
export function useVenueOutageLine(down: boolean): { shown: boolean; retry: () => void } {
  const store = useContext(OutageContext);
  const id = useId();
  const owner = useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIBE, store?.owner ?? NO_OWNER, store?.owner ?? NO_OWNER);
  useLayoutEffect(() => (store && down ? store.claim(id) : undefined), [store, down, id]);
  if (!store) return { shown: down, retry: reloadAllVenueReads };
  return { shown: down && owner === id, retry: store.retry };
}
