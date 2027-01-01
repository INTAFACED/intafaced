/** Dollars are a decimal text with at most six decimals between services, and whole units of the token in memory: 1 USDC is 1,000,000. Nothing is ever rounded.
 * By hand, because the schemas use it and the app loads those first. */
const DECIMALS = 6;

export function toUnits(amount: string): bigint {
  if (!/^\d{1,20}(\.\d{1,6})?$/.test(amount)) throw new Error('not an amount in dollars');
  const [whole = '', part = ''] = amount.split('.');
  return BigInt(whole + part.padEnd(DECIMALS, '0'));
}
/** The shortest text that says exactly this many units. */
export function toAmount(units: bigint): string {
  if (units < 0n) throw new Error('an amount below zero');
  const all = String(units).padStart(DECIMALS + 1, '0');
  return `${all.slice(0, -DECIMALS)}.${all.slice(-DECIMALS)}`.replace(/\.?0+$/, '');
}
/** Seconds of the network's clock. An instant with parts of a second is refused by the schema, so nothing is lost here. */
export const toSeconds = (instant: string): bigint => BigInt(Date.parse(instant) / 1000);
export const toInstant = (seconds: bigint): string => new Date(Number(seconds) * 1000).toISOString();
