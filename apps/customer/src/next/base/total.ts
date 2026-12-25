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

/** Only missing values can change the split. A withdrawal limit, a vault outside the total and unsolicited coins cannot. */
export const placesRead = (all: readonly Place[]): boolean => all.every((p) => p.aside || p.read === 'known');
export const pricesRead = (all: readonly Gap[]): boolean =>
  all.every((g) => g.aside || /^(leaves-|vault-|vaults$)|^price-.+-unsure$/.test(g.id));

/** Wallet, spending and trading share one denominator. Its unread or cached pieces cannot certify a percentage today. */
export function placeShares(
  places: Known<readonly Place[]>,
  gaps: Known<readonly Gap[]>,
  moving: Known<boolean>,
): ReadonlyMap<Where, string> {
  // The total includes transfers in flight. A place counts them only after arrival.
  if (places.is !== 'known' || gaps.is !== 'known' || moving.is !== 'known' || moving.value || !pricesRead(gaps.value)) return new Map();
  const counted = places.value.filter((p) => !p.aside);
  const shares =
    placesRead(counted) &&
    apportion(
      counted.map((p) => p.value),
      100,
    );
  return new Map(shares ? counted.map((p, i) => [p.where, `${shares[i]}%`] as const) : []);
}
