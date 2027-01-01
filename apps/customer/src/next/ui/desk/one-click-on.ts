/** Whether one-click trading is on, for what comes after the desk stands. The desk's own look at it is `one-click.tsx`. */
import { agreedIn, AT_ONCE_MOST } from '../../base/at-once';
import type { AtOnce, Plug } from '../../plug';
import { useAccountScope, useFeed, usePlug, useShelf, val } from './core';

/** The phone asks by itself: there it is a hold on the order button, for limit orders, and the book never sends. */
export const AGREED_PHONE = 'limit 10000 hold';
const PHONE: AtOnce = { market: false, most: AT_ONCE_MOST };
/** Not on somebody else's account, and not in a replay. */
export const trades = (p: Plug): boolean => p.mode !== 'watching' && p.replayAt === undefined && p.replayUntil === undefined;
export function useOneClick(phone = false) {
  const p = usePlug(),
    scope = useAccountScope(),
    desk = useShelf<string | null>('one-click', null),
    thumb = useShelf<string | null>('one-click-phone', null),
    shelf = phone ? thumb : desk,
    /** To whoever is signed in: nothing is kept for anybody else. */
    offered = scope !== null && trades(p);
  const kept = val(useFeed(shelf)),
    yes = phone ? (kept === AGREED_PHONE ? PHONE : null) : agreedIn(kept);
  /** What they said yes to. Null: off. */
  return { offered, on: offered ? yes : null, kept, scope, shelf };
}
