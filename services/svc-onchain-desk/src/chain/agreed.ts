import type { Hex } from 'viem';

/** What was found between two blocks, and where nobody would answer. */
export interface Found {
  readonly ids: readonly Hex[];
  /** The first block of each piece that couldn't be read. */
  readonly unread: readonly bigint[];
}
/** The smallest piece that is still asked for. Whoever refuses that refuses everything. */
const LEAST = 500n;

/**
 * Reads a long piece of the chain with a node that we know nothing about. Each allows another number of blocks in one question, and none says how many. So all
 * of it is asked for first, and what is refused in two halves.
 */
export async function foundIn(
  ask: (from: bigint, to: bigint) => Promise<readonly Hex[]>,
  { from, to }: { readonly from: bigint; readonly to: bigint },
): Promise<Found> {
  const [ids, unread] = [new Set<Hex>(), new Array<bigint>()];
  // The longest that went through. Nothing longer is tried again after a refusal.
  let most = to - from + 1n;
  for (let at = from; at <= to;) {
    const end = at + most - 1n < to ? at + most - 1n : to;
    const found = await ask(at, end).catch(() => null);
    if (found === null && most > LEAST) {
      most = most / 2n > LEAST ? most / 2n : LEAST;
      continue;
    }
    if (found === null) {
      unread.push(at);
      // One that answers nothing at all isn't asked thousands of times.
      if (ids.size === 0 && unread.length >= 3) return { ids: [], unread };
    } else for (const id of found) ids.add(id);
    at = end + 1n;
  }
  return { ids: [...ids], unread };
}
