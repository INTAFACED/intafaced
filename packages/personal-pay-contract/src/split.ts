/** Splits an amount in the token's smallest units into equal parts. What does not divide goes to the first ones, one unit each. */
export function splitEqually(total: bigint, people: number): bigint[] {
  if (!Number.isInteger(people) || people < 1) throw new Error('at least one person');
  const n = BigInt(people);
  const rest = total % n;
  return Array.from({ length: people }, (_, i) => total / n + (BigInt(i) < rest ? 1n : 0n));
}

/** One cent, in units of a dollar with six decimals. A bill in whole cents is split in whole cents: nobody is asked for a third of one. */
const CENT = 10_000n;

/**
 * What everybody owes of a bill, in the token's smallest units. Always adds up to the total exactly. `shares`: what was written behind each
 * person, or null. The page shows this before the bill is made, and the service makes it with the same lines. `no`: why it cannot be split.
 */
export function splitBill(
  total: bigint,
  shares: ReadonlyArray<bigint | null>,
  includeMe: boolean,
): { readonly own: bigint; readonly shares: bigint[] } | { readonly no: string } {
  const given = shares.filter((s) => s !== null);
  if (given.length === 0) {
    const people = shares.length + (includeMe ? 1 : 0);
    const parts =
      total % CENT === 0n && total / CENT >= BigInt(people)
        ? splitEqually(total / CENT, people).map((cents) => cents * CENT)
        : splitEqually(total, people);
    const theirs = parts.slice(0, shares.length);
    if (theirs.some((s) => s === 0n)) return { no: 'This total is too small for so many people.' };
    return { own: parts[shares.length] ?? 0n, shares: theirs };
  }
  if (given.length !== shares.length) return { no: 'Give an amount for every share, or for none.' };
  const own = total - given.reduce((a, b) => a + b, 0n);
  if (own < 0n) return { no: 'The shares come to more than the total.' };
  if (own > 0n && !includeMe) return { no: 'The shares come to less than the total.' };
  return { own, shares: given };
}
