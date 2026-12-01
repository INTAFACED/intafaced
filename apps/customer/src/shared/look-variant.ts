import { isTestBuild } from './test-build';

/**
 * The design round's switch: a beta-path screen draws 2 or 3 layouts in the new look, and the
 * owner picks one once on a live link. `?look=a|b|c` chooses the layout on a test or beta build (both carry the TEST
 * banner, shared/test-build.ts); a real-money build ignores it and draws layout a. The choice is kept for the tab, so
 * walking from one page of a screen to the next keeps the layout being judged; `?look=a` goes back.
 * After the owner picks, the follow-up keeps his layout and deletes the others and that screen's use of this switch.
 */
export type LookVariant = 'a' | 'b' | 'c';

const KEY = 'intafaced.customer.look-variant.v1';
const VARIANTS: readonly LookVariant[] = ['a', 'b', 'c'];
const asVariant = (value: string | null | undefined): LookVariant | undefined => VARIANTS.find((variant) => variant === value);

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const tabStore = (): Store | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

/** The layout for this page: `search` is the page's query (`?look=b`); `testBuild` and `store` are passed by tests. */
export function lookVariant(search: string, testBuild: boolean = isTestBuild(), store: Store | undefined = tabStore()): LookVariant {
  if (!testBuild) return 'a';
  const asked = asVariant(new URLSearchParams(search).get('look'));
  try {
    if (asked) store?.setItem(KEY, asked);
    return asked ?? asVariant(store?.getItem(KEY)) ?? 'a';
  } catch {
    return asked ?? 'a';
  }
}

/** The screen's hook: the layout to draw for the page's query. */
export function useLookVariant(search: string): LookVariant {
  return lookVariant(search);
}
