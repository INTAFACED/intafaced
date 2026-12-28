import { add, apportion, cmp, isZero, round, sign, sub } from './dec.ts';
import type { Gap, Place, Where } from '../plug/money.ts';
import type { Account, Dec, Holding, Known, Position } from '../plug.ts';

/** What may leave carries a placeholder where nobody knows it, even when the rest of the account is current. */
export const accountAmount = (a: Account | null, field: 'equity' | 'withdrawable'): Dec | null =>
  !a || (field === 'withdrawable' && a.unread?.includes(field)) ? null : (a[field] ?? null);

/** What an account shows as its total. Null: the exchange gave no such figure, and what it gave is a part of it, so nobody may read it as the whole. */
export const totalOf = (a: Account): Dec | null => a.everything ?? (a.forCoins && a.inTrading === null ? null : accountAmount(a, 'equity'));
/** All that lies in the trading account, where a change of the `place` ends. Null: not known. */
export const placeOf = (a: Account): Dec | null => (a.inTrading === undefined ? accountAmount(a, 'equity') : a.inTrading);
/** What that total is made of. While a copied account stands, what they have themselves lies beside it, and is in no sum and no share. */
export const countedIn = (all: readonly Holding[]): readonly Holding[] => all.filter((h) => !h.aside);
/** What a coin is worth as it stands on a screen: in the cents that come to the sum above it. What is worked out from it takes the exact `value`. */
export const inCents = (h: Pick<Holding, 'value' | 'cents'>): Dec | null => h.cents ?? h.value;
/** What an open trade has made as it stands on a screen: in the cents that come to the open profit above it. A sum of some trades is made of these. */
export const madeInCents = (p: Pick<Position, 'profit' | 'cents'>): Dec => p.cents ?? p.profit;

/** Only missing values can change the split. A withdrawal limit, a vault outside the total and unsolicited coins cannot. */
export const placesRead = (all: readonly Place[]): boolean => all.every((p) => p.aside || p.read === 'known');
export const pricesRead = (all: readonly Gap[]): boolean =>
  all.every((g) => g.aside || /^(leaves-|vault-|vaults$)|^price-.+-unsure$/.test(g.id));

/** What an unread piece of the wallet is called when the list of its coins didn't come: any coin could lie there. */
export const ANY_COINS = 'Some coins';
/** Whether a piece that couldn't be read could hold this coin. Without a coin: whether it could hold anything. */
export function mayHold(g: Pick<Gap, 'asset' | 'coins'>, asset?: string): boolean {
  const named = g.coins ?? (g.asset === null ? [] : [g.asset]);
  return asset === undefined || !named.length || named.includes(asset) || named.includes(ANY_COINS);
}
/**
 * What of theirs nobody could read: a place, a network of the wallet, a coin on it, or what is on its way. While there is any, what was read is a part,
 * and finding nothing in it is no zero. `asset`: only where that one could lie.
 */
export const unreadOf = (all: readonly Gap[], asset?: string): readonly Gap[] =>
  all.filter(
    (g) =>
      (/^(trading|spending|between)$|^wallet-/.test(g.id) || (g.id === 'dex-equity' && (asset === undefined || asset === 'USDC'))) &&
      mayHold(g, asset),
  );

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

/** The parts of a sum in whole cents that come to it as it is written: the cent that is left over goes where the rounding was closest. Never to a part that is nothing. */
export function centsTo(parts: readonly Dec[], whole: Dec): Dec[] {
  const out = parts.map((x) => round(x, 2, 'half-up'));
  for (let left = sub(whole, add('0', ...out)), n = 0; !isZero(left) && n < parts.length; n++) {
    const cent = sign(left) > 0 ? '0.01' : '-0.01',
      /** How far each part stands from what is written for it, on the side where the cent goes. */ off = parts.map((x, i) =>
        isZero(x) ? '-1' : sign(left) > 0 ? sub(x, out[i]!) : sub(out[i]!, x),
      ),
      at = off.reduce((best, x, i) => (cmp(x, off[best]!) > 0 ? i : best), 0);
    out[at] = add(out[at]!, cent);
    left = sub(left, cent);
  }
  return out;
}
