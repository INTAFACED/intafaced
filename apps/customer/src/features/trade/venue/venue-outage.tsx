import { createContext, useCallback, useContext, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { reloadAllVenueReads } from './shared-read';

type OutageStore = {
  readonly retry: () => void;
  readonly log: (line: string) => void;
  readonly listen: (listener: () => void) => () => void;
  readonly owner: () => string | null;
  readonly claim: (id: string) => () => void;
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
  const claimed: string[] = [];
  const places = new Map<string, Element>();
  const listeners = new Set<() => void>();
  let current: string | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let choosing = false;
  const settle = (next: string | null) => {
    if (next === current) return;
    current = next;
    listeners.forEach((listener) => listener());
  };
  const choose = () => {
    choosing = false;
    if (claimed.length < 2) return settle(claimed[0] ?? null);
    const placed = claimed.flatMap((id) => {
      const element = places.get(id);
      return element?.isConnected ? [{ id, element }] : [];
    });
    placed.sort((a, b) => firstInPage(a.element, b.element));
    settle(placed.find((p) => shownOnScreen(p.element))?.id ?? placed[0]?.id ?? claimed[0] ?? null);
  };
  // Asking whether a panel is on screen makes the browser lay the whole desk out, so the panels that failed together are asked together.
  const chooseOnce = () => {
    if (choosing) return;
    choosing = true;
    queueMicrotask(choose);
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
    owner: () => current,
    claim: (id) => {
      claimed.push(id);
      chooseOnce();
      watch();
      return () => {
        const at = claimed.indexOf(id);
        if (at >= 0) claimed.splice(at, 1);
        chooseOnce();
        watch();
      };
    },
    place: (id, element) => {
      if (element) places.set(id, element);
      else places.delete(id);
      if (claimed.includes(id)) chooseOnce();
    },
  };
}

const OutageContext = createContext<OutageStore | null>(null);
export const OutageSlotContext = createContext<HTMLElement | null>(null);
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

export type OutageLine = {
  readonly shown: boolean;
  readonly retry: () => void;
  readonly log: (line: string) => void;
  readonly place: (element: Element | null) => void;
};

const NO_PLACE = () => undefined;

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
  const place = useCallback((element: Element | null) => store?.place(id, element), [store, id]);
  if (!store) return { shown: down, retry: reloadAllVenueReads, log: warn, place: NO_PLACE };
  return { shown: down && owner === id, retry: store.retry, log: store.log, place };
}
