import { useSyncExternalStore } from 'react';
import { isTestBuild } from './test-build';

/**
 * The design round's switch (the owner's decision, 1 Dec: each beta-path screen gets 2–3 layouts and he picks one on a
 * live link). `?look=a|b|c` on a test or beta build picks the layout a screen draws; the pick stays for the tab's session,
 * so a move inside the room that rewrites the address (opening a sheet, closing it) keeps it. A real-money build (no TEST
 * banner, `isTestBuild`), no value or an unknown one draws layout a, today's. The switch changes arrangement only, never
 * a word, a role or a name. After the owner's pick, the keep-one follow-up deletes the screen's other layouts.
 */
export type LookVariant = 'a' | 'b' | 'c';

const KEY = 'intafaced.look';
const VARIANTS: readonly LookVariant[] = ['a', 'b', 'c'];

const isVariant = (value: string | null | undefined): value is LookVariant => VARIANTS.includes(value as LookVariant);

/** The layout for this address and session: the address's `look` first, then the session's last pick, else a. */
export function readLookVariant(search: string, testBuild: boolean, store: Pick<Storage, 'getItem' | 'setItem'> | undefined): LookVariant {
  if (!testBuild) return 'a';
  const asked = new URLSearchParams(search).get('look')?.toLowerCase();
  if (isVariant(asked)) {
    keep(store, asked);
    return asked;
  }
  let kept: string | null = null;
  try {
    kept = store?.getItem(KEY) ?? null;
  } catch {
    kept = null;
  }
  return isVariant(kept) ? kept : 'a';
}

/** Keeps the pick for the session; storage that refuses (private mode) leaves the address to decide this page alone. */
function keep(store: Pick<Storage, 'setItem'> | undefined, variant: LookVariant) {
  try {
    store?.setItem(KEY, variant);
  } catch {
    return;
  }
}

const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};

const session = (): Storage | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

/** The layout this screen draws: always a on a real-money build. */
export function useLookVariant(): LookVariant {
  return useSyncExternalStore(
    subscribe,
    () => readLookVariant(location.search, isTestBuild(), session()),
    () => 'a',
  );
}
