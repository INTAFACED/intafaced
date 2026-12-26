/** On a copied account: which trades came with the copy, and which somebody opened here themselves. */
import type { Position, Time } from '../../plug.ts';

type Opened = Pick<Position, 'openedAt' | 'sentHere'>;
/**
 * Opened after the copy was made, by an order that was sent from here. The time alone isn’t enough: an order that waited on the copied account comes
 * along too, and can open a trade much later. One that nobody can tell isn’t called their own. `copied`: null where no copy stands.
 */
export const openedHere = (p: Opened, copied: Time | null): boolean =>
  copied !== null && p.sentHere === true && p.openedAt !== null && p.openedAt > copied;

/** Their own stand first, the newest at the top, so that no list ever folds the trade they have just made. The others keep their order. */
export function ownFirst<T extends Opened>(trades: readonly T[], copied: Time | null): T[] {
  const own = trades.filter((p) => openedHere(p, copied));
  if (!own.length) return [...trades];
  return [...own.sort((a, b) => b.openedAt! - a.openedAt!), ...trades.filter((p) => !openedHere(p, copied))];
}
