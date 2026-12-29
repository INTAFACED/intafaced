import type { Entry } from './desk-entry';

/** Whoever asked for the desk's search before the app was here writes on in the same field until that takes it (`frame/keys.ts`). Null: nobody did. */
export function firstKeys(): Entry | null {
  const keys = window.__ifcKeys;
  delete window.__ifcKeys;
  if (!keys?.asked) {
    keys?.ends();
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
