import type { Hex } from 'viem';
import type { Block, Chain, Header } from './chain.js';

/** Questions to the node at the same time. */
const AT_ONCE = 10;
/** Proven blocks we remember. More than half a day of them. */
const REMEMBERED = 5_000n;
/** On a network that has not made a block final for so long, nothing counts as final. */
const FURTHEST = 2_000n;

/**
 * The same rule as in the payout desk (services/svc-payout-desk/src/chain/line.ts).
 *
 * One unbroken line of blocks, each naming the one before it, from a final block up to the newest. Behind one address there can be several
 * nodes, and while the chain changes they do not all show the same branch. So nothing a node says about a block counts unless that very
 * block, by its hash, is on this line.
 */
export class Line {
  private readonly proven = new Map<bigint, Hex>();
  private lowest = 0n;
  private highest = -1n;
  /** Read and not proven yet. Kept for the next try, so a long way does not start again when the node refuses once. */
  private readonly read = new Map<Hex, Header>();

  constructor(private readonly chain: Pick<Chain, 'block'>) {}

  /**
   * Walks back from `head`, parent by parent, until it reaches `from`. `other`: it does not, so `head` is on a branch without `from`.
   * `unknown`: the node could not give a block on the way.
   */
  async prove(from: Block, head: Header): Promise<'proven' | 'other' | 'unknown'> {
    if (head.number < from.number || head.number - from.number > FURTHEST) return 'unknown';
    const fresh: Array<readonly [bigint, Hex]> = [];
    let at = head.number;
    let hash = head.hash;
    this.read.set(head.hash, head);
    while (this.proven.get(at) !== hash) {
      fresh.push([at, hash]);
      if (at === from.number) break;
      const header = await this.header(at, hash, from.number);
      if (header === null) return 'unknown';
      hash = header.parent;
      at--;
    }
    // Either it met what was proven before, or it went all the way.
    const met = this.proven.get(at) === hash;
    if (met && !this.proven.has(from.number)) {
      this.forget();
      return this.prove(from, head);
    }
    if ((met ? this.proven.get(from.number) : hash) !== from.hash) return 'other';
    if (!met) {
      this.forget();
      this.lowest = from.number;
    }
    for (let gone = this.highest; gone > head.number; gone--) this.proven.delete(gone);
    for (const [number, h] of fresh) this.proven.set(number, h);
    this.highest = head.number;
    for (; this.highest - this.lowest >= REMEMBERED && this.lowest < from.number; this.lowest++) this.proven.delete(this.lowest);
    this.read.clear();
    return 'proven';
  }
  private forget(): void {
    this.proven.clear();
    this.highest = -1n;
  }

  private async header(number: bigint, hash: Hex, lowest: bigint): Promise<Header | null> {
    const known = this.read.get(hash);
    if (known) return known;
    // By number, several at once, because that is quick. Only one with the right hash is used. No further than what is proven already.
    const until = number > this.highest && this.highest > lowest ? this.highest : lowest;
    const numbers = Array.from({ length: AT_ONCE }, (_, i) => number - BigInt(i)).filter((n) => n >= until);
    if (this.read.size > Number(REMEMBERED)) this.read.clear();
    for (const h of await Promise.all(numbers.map((n) => this.chain.block(n)))) if (h !== null) this.read.set(h.hash, h);
    return this.read.get(hash) ?? (await this.chain.block(hash));
  }
}
