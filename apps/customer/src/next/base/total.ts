import { add, apportion, cmp, mul } from './dec.ts';
import type { Elsewhere, Gap, Place, Where } from '../plug/money.ts';
import type { Account, Dec, Holding, Known, Position } from '../plug.ts';

/** What may leave carries a placeholder where nobody knows it, even when the rest of the account is current. */
export const accountAmount = (a: Account | null, field: 'equity' | 'withdrawable'): Dec | null =>
  !a || (field === 'withdrawable' && a.unread?.includes(field)) ? null : (a[field] ?? null);

/** What an account shows as its total. Null: the exchange gave no such figure, and what it gave is a part of it, so nobody may read it as the whole. */
export const totalOf = (a: Account): Dec | null =>
  a.everything ?? (a.lends ? (a.inTrading ?? null) : a.forCoins && a.inTrading === null ? null : accountAmount(a, 'equity'));
/** Whether that total lacks a place nobody could read, or is trading alone. It is no later point of a line that counted everything: joined to it, the line would fall as if money were lost. */
export const isPartTotal = (a: Account): boolean => a.part === true || a.everything === undefined;
/** What lies in the open wallet, its trading account and the places that belong to no wallet: all that an order or a payment can be measured against. */
export const hereOf = (a: Account | null | undefined): Dec | null => a?.here ?? a?.everything ?? null;
/**
 * Whether `everything` has another wallet in it. What prices would do is worked out from the trades and coins of the open one, so where this is true the sum
 * beside such an answer is the open wallet's (`hereOf`), and says so.
 */
export const hasApart = (a: Account | null | undefined): boolean => a?.here !== undefined && a.here !== a.everything;
/** All that lies in the trading account, where a change of the `place` ends. Null: not known. */
export const placeOf = (a: Account): Dec | null => (a.inTrading === undefined ? accountAmount(a, 'equity') : a.inTrading);
/** What that total is made of. While a copied account stands, what they have themselves lies beside it, and is in no sum and no share. */
export const countedIn = (all: readonly Holding[]): readonly Holding[] => all.filter((h) => !h.aside);
/** What a coin is worth as it stands on a screen: in the cents that come to the sum above it. What is worked out from it takes the exact `value`. */
export const inCents = (h: Pick<Holding, 'value' | 'cents'>): Dec | null => h.cents ?? h.value;
/** What lies there as it stands on a screen: of dollars in trading also those that are borrowed, as in Money. The loan is a line of its own below zero. */
export const liesThere = (h: Pick<Holding, 'value' | 'cents' | 'borrowed'>): Dec | null => {
  const own = inCents(h);
  return own !== null && h.borrowed ? add(own, h.borrowed.cents) : own;
};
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
/** Every place that the total counts. A new one doesn't compile before it stands here, so none can be missing from a total that calls itself whole. */
const COUNTED: Readonly<Record<Where, true>> = {
  trading: true,
  wallet: true,
  spending: true,
  savings: true,
  protected: true,
  ideas: true,
  orders: true,
};
/** A gap on a line of its own: what is missing, and why where somebody said it. */
export const gapLine = ({ words, why }: Pick<Gap, 'words' | 'why'>): string => (why ? `${words}. ${why}` : words);
/** Whether a gap is a place that couldn't be read, or a part of one ("wallet-Base", "orders-ETH"). Without it the total is less than they have. */
export const isPlaceGap = (id: string): boolean => Object.hasOwn(COUNTED, id.split('-')[0]!);
/** The same with what is on its way between two places, which stands in neither. */
export const lacks = (id: string): boolean => id === 'between' || isPlaceGap(id);
/**
 * What of theirs nobody could read: a place, a network of the wallet, a coin on it, or what is on its way. While there is any, what was read is a part,
 * and finding nothing in it is no zero. `asset`: only where that one could lie.
 */
export const unreadOf = (all: readonly Gap[], asset?: string): readonly Gap[] =>
  all.filter((g) => (lacks(g.id) || (g.id === 'dex-equity' && (asset === undefined || asset === 'USDC'))) && mayHold(g, asset));

/** More than nothing, and less than a tenth of a percent of the whole: written "0.0%", it would say that nothing is there. */
export const TINY = '<0.1%';
export const isTiny = (part: Dec, whole: Dec): boolean => cmp(part, '0') > 0 && cmp(mul(part, '1000', 'half-up'), whole) < 0;
/** A share as it stands on a screen, from the tenths of a percent that `apportion` gave out. Only a real nothing is "0.0%". */
export function tenthsText(tenths: bigint, part: Dec, whole: Dec): string {
  if (isTiny(part, whole)) return TINY;
  const n = tenths === 0n && cmp(part, '0') > 0 ? 1n : tenths;
  return `${n / 10n}.${n % 10n}%`;
}

/** Wallet, spending and trading share one denominator. Its unread or cached pieces cannot certify a percentage today. */
export function placeShares(
  places: Known<readonly Place[]>,
  gaps: Known<readonly Gap[]>,
  moving: Known<boolean>,
  others: Known<readonly Elsewhere[]> = { is: 'known', value: [], at: 0 },
): ReadonlyMap<Where, string> {
  // The total includes transfers in flight. A place counts them only after arrival.
  if (places.is !== 'known' || gaps.is !== 'known' || moving.is !== 'known' || moving.value || !pricesRead(gaps.value)) return new Map();
  if (others.is !== 'known' || others.value.some((one) => !one.copy && (one.wallet === null || one.trading === null || one.onItsWay)))
    return new Map();
  const counted = places.value.filter((p) => !p.aside),
    beyond = others.value.flatMap((one) => [one.wallet ?? '0', one.trading ?? '0']);
  const shares = placesRead(counted) && apportion([...counted.map((p) => p.value), ...beyond], 100);
  const whole = add('0', ...counted.map((p) => p.value), ...beyond);
  return new Map(shares ? counted.map((p, i) => [p.where, isTiny(p.value, whole) ? TINY : `${shares[i]}%`] as const) : []);
}
