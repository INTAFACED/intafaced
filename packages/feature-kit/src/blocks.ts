type Hash = `0x${string}`;

/** A block by its name. */
export interface BlockName {
  readonly number: bigint;
  readonly hash: Hash;
}
export interface Header extends BlockName {
  readonly parentHash: Hash;
}
/** Where headers come from. It may be another node for each question, and each of them may be behind or on a branch that is gone. */
export interface Headers {
  /** The block that this node has at that height, on whatever branch it is. */
  byNumber(number: bigint): Promise<Header>;
  byHash(hash: Hash): Promise<Header>;
}

const PAGE = 100n;
const FAR = 10n;
const TRIES = 4;
/** So many new ones for one question. What is further away is known a little better after each try. */
const MOST_AT_ONCE = 5_000;
const KEPT = 100_000;
const KEPT_WALKS = 1_000;
function forget<V>(all: Map<Hash, V>, most: number): void {
  const [oldest] = all.keys();
  if (all.size > most && oldest !== undefined) all.delete(oldest);
}

/**
 * WHETHER ONE BLOCK LIES UNDER ANOTHER. A block's hash says which block came before it, for ever and whoever is asked. So the way down from a block is the
 * same on every node, and what lies on it belongs to that block's branch. A height alone says nothing: two nodes can have two blocks there.
 */
export class Blocks {
  /** The block before, by hash. */
  private readonly before = new Map<Hash, Hash>();
  /** From where a way down began to where it had got to. So a gap of any length is closed in the end, and a long one is kept in one line. */
  private readonly walked = new Map<Hash, BlockName>();
  private readonly coming = new Map<Hash, Promise<void>>();
  constructor(private readonly ask: Headers) {}

  /** Throws when no node shows the way between them: then nobody knows. */
  async under(old: BlockName, tip: BlockName): Promise<boolean> {
    let at: BlockName = tip;
    let asked = tip.number + PAGE;
    let left = MOST_AT_ONCE;
    while (at.number > old.number) {
      const far = this.walked.get(at.hash);
      if (far !== undefined && far.number >= old.number) {
        at = far;
        continue;
      }
      let hash = this.before.get(at.hash);
      if (hash === undefined) {
        this.walk(tip, at);
        if (left <= 0) throw new Error(`the way down from block ${tip.number} to ${old.number} isn’t known yet`);
        // Where the last page didn't get us far, its nodes are of several branches. By its hash there is only one answer.
        const alone = asked - at.number < FAR;
        [asked, left] = [at.number, left - (alone ? 1 : Number(PAGE))];
        await this.learn(at, alone ? at.number : old.number);
        hash = this.before.get(at.hash);
        if (hash === undefined) throw new Error(`no node shows the block before ${at.hash}`);
      }
      at = { number: at.number - 1n, hash };
    }
    this.walk(tip, at);
    return at.number === old.number && at.hash === old.hash;
  }
  private walk(from: BlockName, to: BlockName): void {
    if (to.number < (this.walked.get(from.hash) ?? from).number) forget(this.walked.set(from.hash, to), KEPT_WALKS);
  }

  private learn(from: BlockName, down: bigint): Promise<void> {
    const known = this.coming.get(from.hash);
    if (known) return known;
    const one = this.fetch(from, down).finally(() => this.coming.delete(from.hash));
    this.coming.set(from.hash, one);
    return one;
  }
  /** A page of them by height, because that goes in one question, and none where `down` is the block itself. Whichever branch each is from, its hash and the one before it belong together. */
  private async fetch(from: BlockName, down: bigint): Promise<void> {
    const end = from.number - PAGE > down ? from.number - PAGE : down;
    const heights = Array.from({ length: Number(from.number - end) }, (_, i) => from.number - BigInt(i));
    const said = await Promise.allSettled(heights.map((number) => this.ask.byNumber(number)));
    for (const one of said) if (one.status === 'fulfilled') this.keep(one.value);
    // The next node that is asked can be one that has it.
    for (let left = TRIES; !this.before.has(from.hash);)
      try {
        this.keep(await this.ask.byHash(from.hash));
      } catch (err) {
        if (--left <= 0) throw err;
      }
  }
  private keep({ hash, parentHash }: Header): void {
    forget(this.before.set(hash, parentHash), KEPT);
  }
}
