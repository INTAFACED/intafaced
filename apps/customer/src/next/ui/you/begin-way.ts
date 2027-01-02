/** The way to more dollars, from where money is added. It stands apart, so that those rooms don't load the account's own files for it. */
import { cmp } from '../../base/dec.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { whole } from '../columns/figure.ts';
import type { Page } from '../columns/trail.ts';

export const BEGIN: Page = { k: 'account', act: { do: 'dollars' } };
/** Fewer dollars than any order takes. */
const LEAST_ORDER = '10';

/** Null: there is none. `first`: they have too little for any order, so it comes before the rest. */
export function useBegin(): { readonly name: string; readonly more: string; readonly first: boolean } | null {
  const now = useKnown(usePlug().runs?.now);
  if (!now) return null;
  const { worth, coins } = now.now;
  return {
    name: `Add ${whole(now.add.least)} or more to this account`,
    more: 'Not real money',
    first: worth !== null && cmp(worth, LEAST_ORDER) < 0 && coins.length === 0,
  };
}
