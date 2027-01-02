/** Where a page hears what would be after the trade somebody is writing. What works it out (`would.ts`) comes with the form. */
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Dec } from '../../plug.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Then, TradeThen } from './would.ts';
import { Would } from './would-here.ts';

export const WouldIs = createContext(new Would());
/** `of` gives a thing out of the maps, or a plain value, so that a row draws only when its own answer changes. */
export function useWould<T>(of: (t: Then) => T): T | null {
  const w = useContext(WouldIs),
    read = (): T | null => {
      const t = w.read();
      return t ? (of(t) ?? null) : null;
    };
  return useSyncExternalStore(w.watch, read, read);
}

/** The leverage a trade that isn't there yet would open with: its own, or the one its market is set to, as the review counts. Null: not read. */
export function useFreshLeverage(fresh: NonNullable<TradeThen['fresh']>): Dec | null {
  const plug = usePlug(),
    set = useKnown(fresh.leverage === null ? plug.setting?.(fresh.market) : undefined);
  return fresh.leverage ?? set?.leverage ?? null;
}
