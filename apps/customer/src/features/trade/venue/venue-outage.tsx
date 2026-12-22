import { createContext, useCallback, useContext, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { reloadAllVenueReads } from './shared-read';

type OutageStore = {
  readonly retry: () => void;
  readonly log: (line: string) => void;
  readonly listen: (listener: () => void) => () => void;
  readonly owner: (about: string) => string | null;
  readonly claim: (id: string, about: string) => () => void;
  readonly place: (id: string, element: Element | null) => void;
};

const RECHECK_MS = 1_000;

function shownOnScreen(element: Element): boolean {
  if (typeof element.checkVisibility === 'function') return element.checkVisibility();
  return element instanceof HTMLElement && element.offsetParent !== null;
}

function firstInPage(a: Element, b: Element): number {
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

function outageStore(retry: () => void, log: (line: string) => void): OutageStore {
  const claimed: { readonly id: string; readonly about: string }[] = [];
  const places = new Map<string, Element>();
  const listeners = new Set<() => void>();
  const owners = new Map<string, string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const firstOf = (about: string) => {
    const same = claimed.filter((one) => one.about === about);
    const placed = same.flatMap(({ id }) => {
      const element = places.get(id);
      return element?.isConnected ? [{ id, element }] : [];
    });
    placed.sort((a, b) => firstInPage(a.element, b.element));
    return placed.find((p) => shownOnScreen(p.element))?.id ?? placed[0]?.id ?? same[0]?.id ?? null;
  };
  const choose = () => {
    let changed = false;
    for (const about of new Set([...owners.keys(), ...claimed.map((one) => one.about)])) {
      const next = firstOf(about);
      if (next === (owners.get(about) ?? null)) continue;
      changed = true;
      if (next === null) owners.delete(about);
      else owners.set(about, next);
    }
    if (changed) listeners.forEach((listener) => listener());
  };
  const watch = () => {
    if (claimed.length > 0 && timer === undefined) timer = setInterval(choose, RECHECK_MS);
    if (claimed.length === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  return {
    retry,
    log,
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    owner: (about) => owners.get(about) ?? null,
    claim: (id, about) => {
      const claim = { id, about };
      claimed.push(claim);
      choose();
      watch();
      return () => {
        const at = claimed.indexOf(claim);
        if (at >= 0) claimed.splice(at, 1);
        choose();
        watch();
      };
    },
    place: (id, element) => {
      if (element) places.set(id, element);
      else places.delete(id);
      choose();
    },
  };
}

const OutageContext = createContext<OutageStore | null>(null);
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

export type OutageLine = {
  readonly shown: boolean;
  readonly retry: () => void;
  readonly log: (line: string) => void;
  readonly place: (element: Element | null) => void;
};

const NO_PLACE = () => undefined;

export function useVenueOutageLine(down: boolean, about = 'outage'): OutageLine {
  const store = useContext(OutageContext);
  const id = useId();
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!store) return () => undefined;
      const stop = store.listen(listener);
      const release = down ? store.claim(id, about) : undefined;
      return () => {
        release?.();
        stop();
      };
    },
    [store, down, id, about],
  );
  const ownerNow = () => store?.owner(about) ?? null;
  const owner = useSyncExternalStore(subscribe, ownerNow, ownerNow);
  const place = useCallback((element: Element | null) => store?.place(id, element), [store, id]);
  if (!store) return { shown: down, retry: reloadAllVenueReads, log: warn, place: NO_PLACE };
  return { shown: down && owner === id, retry: store.retry, log: store.log, place };
}
