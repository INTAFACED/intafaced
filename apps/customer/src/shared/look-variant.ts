import { useSyncExternalStore } from 'react';
import { isTestBuild } from './test-build';

/**
 * A screen in its design round draws one of two or three whole-screen layouts, picked by `?look=a|b|c` on a test or
 * beta build, so the owner can walk each on a live link and pick one. A real-money build
 * ignores the switch and draws layout a; so does a missing or unknown value. The switch changes arrangement only:
 * every layout shows the same words, data and actions, with the same roles and names, so every journey runs on each.
 * After the pick, the screen keeps its layout and drops its use of this hook.
 */
export type LookVariant = 'a' | 'b' | 'c';

const VARIANTS: readonly LookVariant[] = ['a', 'b', 'c'];

/** The layout `search` asks for, or `a` on a real-money build, without the switch or with an unknown value. */
export function lookVariantOf(search: string, testBuild: boolean): LookVariant {
  if (!testBuild) return 'a';
  const asked = new URLSearchParams(search).get('look');
  return VARIANTS.find((v) => v === asked) ?? 'a';
}

const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};

/** This page's layout, following the address as the app moves. */
export function useLookVariant(): LookVariant {
  return useSyncExternalStore(
    subscribe,
    () => lookVariantOf(location.search, isTestBuild()),
    () => 'a',
  );
}
