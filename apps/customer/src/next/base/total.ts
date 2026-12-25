import { apportion } from './dec.ts';
import type { Place, Where } from '../plug/money.ts';
import type { Account, Dec, Holding } from '../plug.ts';

/** A partial account can carry a placeholder even when the rest of the account is current. */
export const accountAmount = (a: Account | null, field: 'equity' | 'withdrawable'): Dec | null =>
  !a || a.unread?.includes(field) ? null : (a[field] ?? null);

/** What an account shows as its total. Null: the exchange gave no such figure, and what it gave is a part of it, so nobody may read it as the whole. */
export const totalOf = (a: Account): Dec | null => a.everything ?? (a.forCoins && a.inTrading === null ? null : accountAmount(a, 'equity'));
/** What that total is made of. While a copied account stands, what they have themselves lies beside it, and is in no sum and no share. */
export const countedIn = (all: readonly Holding[]): readonly Holding[] => all.filter((h) => !h.aside);

/** Wallet, spending and trading share one denominator. Its unread or cached pieces cannot certify a percentage today. */
export function placeShares(places: readonly Place[]): ReadonlyMap<Where, string> {
  const counted = places.filter((p) => !p.aside);
  const shares =
    counted.every((p) => p.read === 'known') &&
    apportion(
      counted.map((p) => p.value),
      100,
    );
  return new Map(shares ? counted.map((p, i) => [p.where, `${shares[i]}%`] as const) : []);
}
