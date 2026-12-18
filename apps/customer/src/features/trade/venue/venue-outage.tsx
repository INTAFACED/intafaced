import { createContext, useCallback, useContext, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { reloadAllVenueReads } from './shared-read';

type OutageStore = {
  readonly retry: () => void;
  readonly log: (line: string) => void;
  readonly listen: (listener: () => void) => () => void;
  readonly owner: () => string | null;
  readonly claim: (id: string) => () => void;
};

function outageStore(retry: () => void, log: (line: string) => void): OutageStore {
  const queue: string[] = [];
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  return {
    retry,
    log,
    listen: (listener) => {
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
const warn = (line: string) => console.warn(line);

export function VenueOutageProvider({
  children,
  retry = reloadAllVenueReads,
  log = warn,
}: {
  children: ReactNode;
  retry?: () => void;
  log?: (line: string) => void;
}) {
  const [store] = useState(() => outageStore(retry, log));
  return <OutageContext.Provider value={store}>{children}</OutageContext.Provider>;
}

export type OutageLine = { readonly shown: boolean; readonly retry: () => void; readonly log: (line: string) => void };

export function useVenueOutageLine(down: boolean): OutageLine {
  const store = useContext(OutageContext);
  const id = useId();
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!store) return () => undefined;
      const stop = store.listen(listener);
      const release = down ? store.claim(id) : undefined;
      return () => {
        release?.();
        stop();
      };
    },
    [store, down, id],
  );
  const owner = useSyncExternalStore(subscribe, store?.owner ?? NO_OWNER, store?.owner ?? NO_OWNER);
  if (!store) return { shown: down, retry: reloadAllVenueReads, log: warn };
  return { shown: down && owner === id, retry: store.retry, log: store.log };
}
