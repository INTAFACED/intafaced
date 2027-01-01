/** Whether one-click trading is on, for what comes after the desk stands. The desk's own look at it is `one-click.tsx`. */
import type { Plug } from '../../plug';
import { useAccountScope, useFeed, usePlug, useShelf, val } from './core';

/** What was agreed to, with its largest order. Another meaning needs another yes, so it needs another name. */
export const AGREED = 'limit 10000 ticket book chart';
/** The phone asks by itself: there it is a hold on the order button, and the book never sends. */
export const AGREED_PHONE = 'limit 10000 hold';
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
  return { offered, on: val(useFeed(shelf)) === (phone ? AGREED_PHONE : AGREED) && offered, scope, shelf };
}
