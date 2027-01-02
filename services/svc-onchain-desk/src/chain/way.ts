import type { Hex } from 'viem';
import type { Chain, Header } from './chain.js';

/** Blocks asked for together. */
const AT_ONCE = 50;
/** Below the last block we know, only a few are asked for: the chain seldom replaces more. */
const BACK_AT_ONCE = 10;

/** The next question may go to another node. So many times it is asked, and for so long, before we say that we don't know. */
const TRIES = 10;
const PATIENCE_MS = 4_000;

/**
 * The first answer that some node has, or the last error when none of them had one. Only for questions that name a block by its hash:
 * there a node without that block refuses, and any answer is the right one.
 */
export async function fromAny<T>(ask: () => Promise<T>): Promise<T> {
  const until = Date.now() + PATIENCE_MS;
  for (let left = TRIES - 1; ; left--) {
    try {
      return await ask();
    } catch (err) {
      if (left === 0 || Date.now() > until) throw err;
    }
  }
}
/** The block with this hash from any node that has it. Null when none has. */
export async function blockFromAny(chain: Pick<Chain, 'block'>, hash: Hex): Promise<Header | null> {
  const none = new Error('no node has this block');
  return fromAny(async () => {
    const block = await chain.block(hash);
    if (block === null) throw none;
    return block;
  }).catch((err: unknown) => {
    if (err === none) return null;
    throw err;
  });
}

/** Blocks that were read on the way, by their hashes, kept until it is walked: a long one goes on where a refusal stopped it. */
export type Headers = Map<Hex, Header>;

export interface Way {
  /** The block that we knew already and that the way leads from. */
  readonly base: bigint;
  /** Every block after it, the oldest first. Each one names the one before it. */
  readonly blocks: readonly Header[];
}

/**
 * The way from a block that we know up to `top`, block by block. Behind one address there can be several nodes: one stands still, one is
 * on another branch, and each question may go to another one. So a block counts only by its hash, because the one after it names it.
 *
 * Null when a block on the way could not be had: then nothing is known, and it is asked again later. `known` says which hash we have for
 * a number. `lowest`: the oldest block we know.
 */
export async function wayTo(
  chain: Pick<Chain, 'block' | 'headers'>,
  {
    top,
    cursor,
    lowest,
    known,
    kept = new Map(),
  }: {
    top: Header;
    cursor: bigint;
    lowest: bigint;
    known: (numbers: readonly bigint[]) => Promise<ReadonlyMap<bigint, Hex>>;
    kept?: Headers | undefined;
  },
): Promise<Way | null> {
  kept.set(top.hash, top);
  const blocks: Header[] = [];
  let hash = top.hash;
  let at = top.number;
  while (at >= lowest) {
    const ahead = at > cursor ? Number(at - cursor) : BACK_AT_ONCE;
    const numbers = Array.from({ length: Math.min(AT_ONCE, ahead + 1) }, (_, i) => at - BigInt(i)).filter((n) => n >= lowest);
    const ours = await known(numbers);
    if (ours.get(at) === hash) return { base: at, blocks: blocks.reverse() };
    // By number, several at once, because that is quick. What a node gives may be on another branch: only the hash that the block above
    // names is used.
    if (numbers.length > 1 && !kept.has(kept.get(hash)?.parent ?? hash)) {
      const read = await chain.headers(numbers.filter((n) => !ours.has(n)));
      for (const h of read) if (h !== null) kept.set(h.hash, h);
    }
    for (const n of numbers) {
      if (ours.get(n) === hash) return { base: n, blocks: blocks.reverse() };
      const header = kept.get(hash) ?? (await blockFromAny(chain, hash));
      if (header === null || header.number !== n) return null;
      kept.set(header.hash, header);
      blocks.push(header);
      hash = header.parent;
      at = n - 1n;
    }
  }
  throw new Error('onchain_desk.reorganisation_too_deep: no block we remember is still part of the chain');
}

/**
 * Where to begin when nothing is known yet: at `wanted`, or further down, so that nobody can replace it any more. No node is believed
 * about that. The way goes from the newest block down, parent by parent, through the final one, and ends at a block that is not newer
 * than that and as old as a final block is, or at the very first one. Null when this could not be shown now.
 */
export async function firstBlock(
  chain: Pick<Chain, 'block' | 'headers' | 'latest' | 'final'>,
  { wanted, old, read }: { wanted: bigint; old: bigint; read: Headers },
): Promise<Header | null> {
  const [head, final] = await Promise.all([chain.latest(), chain.final()]);
  // Then the way down from it could never meet the final one.
  if (head.number < final.number) return null;
  let at: Header = head;
  for (;;) {
    // The final block that one node names must be on the way from the newest one that another names.
    if (at.number === final.number && at.hash !== final.hash) return null;
    if (at.number === 0n || (at.number <= wanted && at.number <= final.number && head.time - at.time >= old)) return at;
    const down = await parentOf(chain, { of: at, lowest: 0n, read });
    if (down === null) return null;
    at = down;
  }
}

/** The block before this one, by the hash that it names. The ones before that are read with it, by their numbers, because that is quick. */
async function parentOf(
  chain: Pick<Chain, 'block' | 'headers'>,
  { of, lowest, read }: { of: Header; lowest: bigint; read: Headers },
): Promise<Header | null> {
  if (!read.has(of.parent)) {
    const numbers = Array.from({ length: AT_ONCE }, (_, i) => of.number - 1n - BigInt(i)).filter((n) => n >= lowest);
    for (const h of await chain.headers(numbers)) if (h !== null) read.set(h.hash, h);
  }
  const header = read.get(of.parent) ?? (await blockFromAny(chain, of.parent));
  if (header === null || header.number !== of.number - 1n) return null;
  read.set(header.hash, header);
  return header;
}
