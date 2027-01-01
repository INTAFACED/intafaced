import type { Hex } from 'viem';

/** A block as the network hands it out: what it is, and what it says it follows. */
export interface Header {
  readonly number: bigint;
  readonly hash: Hex;
  readonly parentHash: Hex;
}
const PAGE = 100n;
/** So many blocks are followed in one round. The next round goes on from there. */
const A_ROUND = 2_000n;

/**
 * The blocks that nothing can take back, each held to the next one by the hash that it names. Several nodes can stand behind one address, and while one
 * of them calls a block final, another one may still show a branch that is gone. Side by side their answers would make a payment of that branch final.
 * So no block counts for its number alone: only what the final block itself follows from, whoever handed it out. And each final block has to follow from
 * the one before it. One that doesn't is believed by nobody here: which of the two was wrong can't be told from inside, so nothing is concluded until they
 * agree again or somebody starts the service anew.
 */
export class Line {
  /** Every block from `low` to `high`. */
  private readonly hashes = new Map<bigint, Hex>();
  private low = 0n;
  private high = 0n;
  /** What the lowest one follows. */
  private below: Hex = '0x';
  /** The blocks between these two, both of them included, in their order. */
  constructor(private readonly read: (from: bigint, to: bigint) => Promise<readonly Header[]>) {}

  /** The block that stands there for good. Null: that isn't proven, or not yet. */
  at = (number: bigint): Hex | null => this.hashes.get(number) ?? null;

  /** Follows this final block back to `down`, as far as one round goes. What lies under `down` is forgotten. Fails where it contradicts an earlier one. */
  async follow(final: Header, down: bigint): Promise<void> {
    if (this.at(final.number) !== final.hash) await this.goOn(final);
    for (let left = A_ROUND; this.low > down && left > 0n; left -= PAGE) {
      const page = await this.read(this.low - PAGE > down ? this.low - PAGE : down, this.low - 1n);
      const [first] = page;
      // Another node with another branch. The next round asks again.
      if (first === undefined || !linked(page) || page.at(-1)?.hash !== this.below) return;
      for (const b of page) this.hashes.set(b.number, b.hash);
      [this.low, this.below] = [first.number, first.parentHash];
    }
    for (; this.low < down && this.low < this.high; this.low++) {
      this.below = this.at(this.low) ?? this.below;
      this.hashes.delete(this.low);
    }
  }
  /** From the last final block up to this one. */
  private async goOn(final: Header): Promise<void> {
    if (this.hashes.size > 0) {
      const last = this.at(this.high);
      if (final.number <= this.high) throw contradicts();
      if (final.number - this.high <= A_ROUND) {
        const blocks: Header[] = [];
        for (let from = this.high + 1n; from <= final.number; from += PAGE)
          blocks.push(...(await this.read(from, from + PAGE > final.number ? final.number : from + PAGE - 1n)));
        if (!linked(blocks) || blocks[0]?.parentHash !== last || blocks.at(-1)?.hash !== final.hash) throw contradicts();
        for (const b of blocks) this.hashes.set(b.number, b.hash);
        this.high = final.number;
        return;
      }
      // After a long time away the way between them is too long for one round. The earlier one has to stand where it stood.
      if ((await this.read(this.high, this.high))[0]?.hash !== last) throw contradicts();
      this.hashes.clear();
    }
    this.hashes.set(final.number, final.hash);
    [this.low, this.high, this.below] = [final.number, final.number, final.parentHash];
  }
}
const contradicts = (): Error => new Error('a block that is called final doesn’t follow the one before it, so nothing is concluded');
const linked = (blocks: readonly Header[]): boolean => blocks.every((b, i) => i === 0 || b.parentHash === blocks[i - 1]?.hash);
