/**
 * The parts of a sum in whole cents that add up to it, for every screen and every service that writes the same parts down. Amounts are whole numbers of 10^-18,
 * as `parseAmount` gives them.
 */

/** One cent. */
export const CENT = 10n ** 16n;
const over = (a: bigint): bigint => ((a % CENT) + CENT) % CENT;
/** Rounded down, a loss away from nothing. */
export const centsDown = (a: bigint): bigint => a - over(a);
/** To the nearest cent. Half a cent goes away from nothing. */
export const centsNear = (a: bigint): bigint => (a < 0n ? -centsNear(-a) : centsDown(a + CENT / 2n));

/** One part of a sum. `last`: the higher it is, the later the part is touched, for a figure that also stands somewhere by itself. */
export interface Part {
  readonly of: bigint;
  readonly last: number;
}
/**
 * The parts of a sum in whole cents, so that together they are exactly `whole` to its nearest cent, as it is written itself. Each goes to its nearest cent, and what is then missing goes, a cent at a time,
 * where the rounding was closest. Never to a part that is nothing, and none is written a whole cent beside what it is while another can take it. A part that
 * reads as $0.00 gets a cent, and one of a single cent loses it, only after every other one: a millionth would stand there as money.
 */
export function sharedCents(parts: readonly Part[], whole: bigint): bigint[] {
  const out = parts.map(({ of, last }) => ({ of, last, is: centsNear(of) }));
  for (let left = centsNear(whole) - out.reduce((a, { is }) => a + is, 0n); left !== 0n;) {
    const step = left > 0n ? CENT : -CENT;
    let best: { one: (typeof out)[number]; rank: number; last: number; off: bigint } | null = null;
    for (const one of out) {
      const { of, last, is } = one;
      const next = is + step;
      if (of === 0n || (of > 0n ? next < 0n : next > 0n)) continue;
      const off = step > 0n ? of - is : is - of,
        rank = off <= 0n ? 2 : centsNear(of) === 0n || next === 0n ? 1 : 0;
      if (best === null || (rank !== best.rank ? rank < best.rank : last !== best.last ? last < best.last : off > best.off))
        best = { one, rank, last, off };
    }
    if (best === null) break;
    best.one.is += step;
    left -= step;
  }
  return out.map(({ is }) => is);
}
/** The same where no part comes before another. More than a cent for each is no rounding: these aren't all its parts, and each keeps its own. */
export function centsTo(parts: readonly bigint[], whole: bigint): bigint[] {
  const near = parts.map(centsNear),
    left = whole - near.reduce((a, b) => a + b, 0n);
  if ((left < 0n ? -left : left) > BigInt(parts.length) * CENT) return near;
  return sharedCents(
    parts.map((of) => ({ of, last: 0 })),
    whole,
  );
}
