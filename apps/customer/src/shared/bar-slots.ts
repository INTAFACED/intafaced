import { useSyncExternalStore } from 'react';

/**
 * A room that brings its own top bar (the perp desk) gives the app's bar places in it: the app's links, its notifications
 * and the account are drawn there, and the app's own bar is not. With any place missing the app's bar stays.
 */
export interface BarSlots {
  links: HTMLElement;
  notices: HTMLElement;
  account: HTMLElement;
}

const places = new Map<keyof BarSlots, HTMLElement>();
const watchers = new Set<() => void>();
let slots: BarSlots | null = null;

function put(name: keyof BarSlots, el: HTMLElement | null) {
  if (el) places.set(name, el);
  else places.delete(name);
  const [links, notices, account] = [places.get('links'), places.get('notices'), places.get('account')];
  slots = links && notices && account ? { links, notices, account } : null;
  for (const changed of watchers) changed();
}

const placeFor = (name: keyof BarSlots) => (el: HTMLElement | null) => {
  if (!el) return;
  put(name, el);
  return () => {
    if (places.get(name) === el) put(name, null);
  };
};

/** The `ref` of each place in a room's own bar. */
export const barSlot = { links: placeFor('links'), notices: placeFor('notices'), account: placeFor('account') };

const watch = (changed: () => void) => {
  watchers.add(changed);
  return () => {
    watchers.delete(changed);
  };
};

/** The places a room's own bar gives the app's, or null while the app draws its own. */
export const useBarSlots = () =>
  useSyncExternalStore(
    watch,
    () => slots,
    () => null,
  );
