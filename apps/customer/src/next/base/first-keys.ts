import type { Entry } from './desk-entry';

/**
 * Whoever asked for the search before the app was here writes on in the same field until that takes it (`frame/keys.ts`). Null: nobody did. `on`: it hears
 * them also from now on, for a page that has nobody else to do it until its line stands.
 */
export function firstKeys(on = false): Entry | null {
  const keys = window.__ifcKeys;
  delete window.__ifcKeys;
  if (!keys) return null;
  if (!keys.asked && !on) {
    keys.ends();
    return null;
  }
  return {
    cancel: () => keys.ends(),
    hasSide: () => false,
    take: () => null,
    searching: () => keys.line !== null,
    selection: () => keys.line?.read().at ?? [0, 0],
    pasted: () => !!keys.line?.read().pasted,
    words() {
      const words = keys.line?.read().words ?? '';
      keys.ends();
      return words;
    },
  };
}
