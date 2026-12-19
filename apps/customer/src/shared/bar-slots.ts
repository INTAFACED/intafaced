import { useSyncExternalStore } from 'react';

export type BarParts = 'tb' | 'ds';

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

export const barSlot = { links: placeFor('links'), notices: placeFor('notices'), account: placeFor('account') };

export const barSlotsNow = () => slots;

export const watchBarSlots = (changed: () => void) => {
  watchers.add(changed);
  return () => {
    watchers.delete(changed);
  };
};

export const useBarSlots = () => useSyncExternalStore(watchBarSlots, barSlotsNow, () => null);
