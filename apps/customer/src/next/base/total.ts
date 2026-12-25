import { apportion } from './dec.ts';
import type { Gap, Place, Where } from '../plug/money.ts';
import type { Account, Dec, Holding, Known } from '../plug.ts';

/** A partial account can carry a placeholder even when the rest of the account is current. */
export const accountAmount = (a: Account | null, field: 'equity' | 'withdrawable'): Dec | null =>
  !a || a.unread?.includes(field) ? null : (a[field] ?? null);

/** What an account shows as its total. Null: the exchange gave no such figure, and what it gave is a part of it, so nobody may read it as the whole. */
export const totalOf = (a: Account): Dec | null => a.everything ?? (a.forCoins && a.inTrading === null ? null : accountAmount(a, 'equity'));
/** What that total is made of. While a copied account stands, what they have themselves lies beside it, and is in no sum and no share. */
export const countedIn = (all: readonly Holding[]): readonly Holding[] => all.filter((h) => !h.aside);
/** What a coin is worth as it stands on a screen: in the cents that come to the sum above it. What is worked out from it takes the exact `value`. */
export const inCents = (h: Pick<Holding, 'value' | 'cents'>): Dec | null => h.cents ?? h.value;

/** Wallet, spending and trading share one denominator. Its unread or cached pieces cannot certify a percentage today. */
export function placeShares(
  places: Known<readonly Place[]>,
  gaps: Known<readonly Gap[]>,
  moving: Known<boolean>,
): ReadonlyMap<Where, string> {
  // The total includes transfers in flight. A place counts them only after arrival. What no total ever counts does not change the split: vaults,
  // withdrawal limits, and a coin that isn't one we know, which anybody can send to a wallet.
  if (
    places.is !== 'known' ||
    gaps.is !== 'known' ||
    moving.is !== 'known' ||
    moving.value ||
    gaps.value.some((g) => !g.aside && !/^(leaves-|vault-)|^price-.+-unsure$/.test(g.id))
  )
    return new Map();
  const counted = places.value.filter((p) => !p.aside);
  const shares =
    counted.every((p) => p.read === 'known') &&
    apportion(
      counted.map((p) => p.value),
      100,
    );
  return new Map(shares ? counted.map((p, i) => [p.where, `${shares[i]}%`] as const) : []);
}
