/** Which exchange rate somebody may be shown and pay by, or why there is none. It asks nobody: what the sources said is handed in. */

/** How much of a currency one dollar buys, as one source says it. 18 decimals. */
export interface RateQuote {
  readonly source: string;
  /** Where the source has it from. Two that have it from the same place count as one: they would be wrong together. */
  readonly origin: string;
  readonly perDollar: bigint;
  /** When that was so, from the source itself and never when it was asked. Milliseconds since 1970. */
  readonly at: number;
}
/** TEST values, which the owner decides. One setting each. */
export const RATE_LIMITS = {
  /** An older one is none. */
  oldAfterMs: 60_000,
  /** In hundredths of a percent: how far the highest may be above the lowest. */
  apartBps: 50n,
  /** A bigger step than this from the last one that was taken closes the currency until somebody has looked. */
  jumpBps: 200n,
};
export type RateLimits = typeof RATE_LIMITS;
/** So many sources of different origin have to agree. */
const SOURCES = 2;
/** A source whose clock is further ahead of ours than this is wrong about its time. */
const AHEAD_MS = 5_000;
/** `old`: too few fresh ones. `apart`: they don't agree. `jump`: they agree on something far from the last one. */
export type RateClosed = 'old' | 'apart' | 'jump';
export type Rate = { readonly perDollar: bigint; readonly at: number; readonly from: readonly RateQuote[] };

const further = (a: bigint, b: bigint, bps: bigint): boolean => {
  const [low, high] = a < b ? [a, b] : [b, a];
  return (high - low) * 10_000n > low * bps;
};
export const isFresh = (at: number, now: number, { oldAfterMs }: Pick<RateLimits, 'oldAfterMs'> = RATE_LIMITS): boolean =>
  now - at <= oldAfterMs && at - now <= AHEAD_MS;

/** `last`: the rate that was taken before this one. Null: there has never been one. Every fresh source has to agree, not just two of them. */
export function judgeRate(
  quotes: readonly RateQuote[],
  last: bigint | null,
  now: number,
  limits: RateLimits = RATE_LIMITS,
): Rate | { readonly closed: RateClosed } {
  // A source counts once, with the newest it has said.
  const newest = new Map<string, RateQuote>();
  for (const q of quotes)
    if (q.perDollar > 0n && isFresh(q.at, now, limits) && (newest.get(q.source)?.at ?? -Infinity) < q.at) newest.set(q.source, q);
  const from = [...newest.values()].sort((a, b) => (a.perDollar < b.perDollar ? -1 : 1));
  const [lowest, highest] = [from[0], from.at(-1)];
  if (!lowest || !highest || new Set(from.map((q) => q.origin)).size < SOURCES) return { closed: 'old' };
  if (further(lowest.perDollar, highest.perDollar, limits.apartBps)) return { closed: 'apart' };
  // The middle of what they say, and as old as the oldest of them.
  const perDollar = from.reduce((sum, q) => sum + q.perDollar, 0n) / BigInt(from.length);
  if (last !== null && further(perDollar, last, limits.jumpBps)) return { closed: 'jump' };
  return { perDollar, at: Math.min(...from.map((q) => q.at)), from };
}
