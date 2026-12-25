import type { Account, Dec, Holding } from '../plug.ts';

/** What an account shows as its total. Null: the exchange gave no such figure, and what it gave is a part of it, so nobody may read it as the whole. */
export const totalOf = (a: Account): Dec | null =>
  a.everything ?? (a.unread?.includes('equity') || (a.forCoins && a.inTrading === null) ? null : a.equity);
/** What that total is made of. While a copied account stands, what they have themselves lies beside it, and is in no sum and no share. */
export const countedIn = (all: readonly Holding[]): readonly Holding[] => all.filter((h) => !h.aside);
