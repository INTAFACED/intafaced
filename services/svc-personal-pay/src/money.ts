import { formatUnits, parseUnits } from 'viem';

/** The dollars this service pays with have six decimals, and it refuses to start with any other. */
export const DECIMALS = 6;

/** From the text a call brings to the token's smallest units. Exact: more than six decimals are refused by the call's schema, and here again. */
export function toUnits(amount: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(amount)) throw new Error('not an amount in dollars');
  return parseUnits(amount, DECIMALS);
}
/** The shortest text that says exactly this many units. */
export function toAmount(units: bigint): string {
  if (units < 0n) throw new Error('an amount below zero');
  return formatUnits(units, DECIMALS);
}
export const sumOf = (all: readonly bigint[]): bigint => all.reduce((sum, one) => sum + one, 0n);
