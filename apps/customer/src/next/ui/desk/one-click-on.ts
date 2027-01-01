/** Whether one-click trading is on, for what comes after the desk stands. The desk's own look at it is `one-click.tsx`. */
import { agreedIn } from '../../base/at-once';
import type { Plug } from '../../plug';
import { useAccountScope, useFeed, usePlug, useShelf, val } from './core';

/** Not on somebody else's account, and not in a replay. */
export const trades = (p: Plug): boolean => p.mode !== 'watching' && p.replayAt === undefined && p.replayUntil === undefined;
export function useOneClick() {
  const p = usePlug(),
    scope = useAccountScope(),
    shelf = useShelf<string | null>('one-click', null),
    /** To whoever is signed in: nothing is kept for anybody else. */
    offered = scope !== null && trades(p);
  const kept = val(useFeed(shelf));
  /** Null: off. */
  return { offered, on: offered ? agreedIn(kept) : null, kept, scope, shelf };
}
