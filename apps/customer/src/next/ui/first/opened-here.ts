/** On a copied account: which trades came with the copy, and which somebody opened here themselves. */
import type { Position, Time } from '../../plug.ts';

/**
 * Opened after the copy was made. A trade that came along was opened before it, or nobody can read when. One that can’t be read isn’t called their own.
 * `copied`: null where no copy stands.
 */
export const openedHere = (p: Pick<Position, 'openedAt'>, copied: Time | null): boolean =>
  copied !== null && p.openedAt !== null && p.openedAt > copied;

/** Their own stand first, the newest at the top, so that no list ever folds the trade they have just made. The others keep their order. */
export function ownFirst<T extends Pick<Position, 'openedAt'>>(trades: readonly T[], copied: Time | null): T[] {
  const own = trades.filter((p) => openedHere(p, copied));
  if (!own.length) return [...trades];
  return [...own.sort((a, b) => b.openedAt! - a.openedAt!), ...trades.filter((p) => !openedHere(p, copied))];
}
