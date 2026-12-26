import type { Hex } from 'viem';
import { HASHES_AT_ONCE, KEPT_HASHES, type Block, type Chain, type Header } from './chain.js';
import { sure } from '@intafaced/feature-kit';

/** Questions to the node at the same time, when blocks have to be asked for one by one. */
const AT_ONCE = 10;
/** Blocks before our final one that a line remembers from the one before it. The jumps of a week of Base are 370 of them. */
const REMEMBERED = 2_000;
/** A jump of more than one step ends at a block whose number is a multiple of this, so that the next round comes past the same ones. */
const STOPS = 8_190n;
/** Blocks remembered to be in the past of such a stop. */
const PASSED = 200_000;
/** Parents kept from a walk that is not done. Enough for a day of Base. */
const PARENTS = 500_000;
/** So many blocks are quickly asked for one by one. For more, a refusal may be that of one odd node, so others get a chance first. */
const FEW = 100n;
const CHANCES = 3;

interface Place {
  readonly number: bigint;
  readonly hash: Hex;
}

/**
 * Which block comes before which. A block's hash stands for its whole past, so what is known here is true whatever branch the chain takes.
 *
 * Base makes five blocks a second, so they are not read one by one. The chain keeps the hashes of its last 8,191 blocks itself, and a block
 * is asked, by its hash, which ones are in its past: one question for any of them, however many lie between. Further back it goes in jumps
 * of 8,191. A node can take no notice of the hash and answer for a block of its own, so every single answer has to prove which block it
 * is for: it begins with the block before that one, and the header says which one that is. A node or chain that cannot do this is asked for
 * every block, parent by parent. That is slower and proves the same.
 */
class Ancestry {
  /** The block before each one we have the header of. Kept, so a long way does not start again when the node refuses. */
  private readonly parents = new Map<Hex, Hex>();
  /** What was proven at each stop. It stays true, so a long way gets further in every round, whichever node answers and when. */
  private readonly passed = new Map<Hex, Map<bigint, Hex>>();
  private facts = 0;
  /** How often in a row the past could not be asked for in one question: at the newest block, and at older ones, whose state a node may lack. */
  private readonly refused = { newest: 0, older: 0 };

  constructor(private readonly chain: Chain) {}

  learn(header: Header): void {
    if (this.parents.size > PARENTS) this.parents.clear();
    this.parents.set(header.hash, header.parent);
  }
  /** The hash of the block before this one. Null when the node does not have this block. */
  async parentOf(block: Place): Promise<Hex | null> {
    const known = this.parents.get(block.hash);
    if (known !== undefined) return known;
    const header = await this.chain.block(block.hash);
    if (header === null || header.hash !== block.hash || header.number !== block.number) return null;
    this.learn(header);
    return header.parent;
  }

  /** Which blocks with these numbers are in the past of `end`, itself included. Null when the node could not say it for all of them. */
  async past(end: Place, numbers: readonly bigint[], where: 'newest' | 'older'): Promise<Map<bigint, Hex> | null> {
    const found = new Map<bigint, Hex>([[end.number, end.hash]]);
    let at = end;
    // The newest first. All that is within reach is asked at the same block, because an ordinary node has the state of the newest ones only.
    let left = [...new Set(numbers)].filter((n) => n < end.number && n >= 0n).sort((a, b) => (a > b ? -1 : 1));
    while (left.length > 0) {
      // For those further back than one question goes, it goes on from the last stop within reach.
      const last = at.number - KEPT_HASHES;
      const reach = sure(left.at(-1)) >= last ? last : ((last + STOPS - 1n) / STOPS) * STOPS;
      const near = left.filter((n) => n >= reach);
      left = left.filter((n) => n < reach);
      if (left.length > 0 && near.at(-1) !== reach) near.push(reach);
      const had = this.passed.get(at.hash);
      for (const n of near) if (had?.has(n)) found.set(n, sure(had.get(n)));
      const open = near.filter((n) => !had?.has(n));
      for (let i = 0; i < open.length; i += HASHES_AT_ONCE - 1) {
        const hashes = await this.step(at, open.slice(i, i + HASHES_AT_ONCE - 1), at === end ? where : 'older');
        if (hashes === null) return null;
        for (const [number, hash] of hashes) found.set(number, hash);
        if (at.number % STOPS === 0n) this.remember(at, hashes);
      }
      if (left.length > 0) at = { number: reach, hash: sure(found.get(reach)) };
    }
    return found;
  }

  private remember(stop: Place, hashes: ReadonlyMap<bigint, Hex>): void {
    if (this.facts > PASSED) {
      this.passed.clear();
      this.facts = 0;
    }
    this.passed.set(stop.hash, new Map([...(this.passed.get(stop.hash) ?? []), ...hashes]));
    this.facts += hashes.size;
  }

  /** Blocks not more than `KEPT_HASHES` before `at`, the newest first. */
  private async step(at: Place, numbers: readonly bigint[], where: 'newest' | 'older'): Promise<Map<bigint, Hex> | null> {
    const parent = await this.parentOf(at);
    if (parent === null) return null;
    if (numbers.every((n) => n === at.number - 1n)) return new Map(numbers.map((n) => [n, parent]));
    let failed: unknown = null;
    const hashes = await this.chain.pastOf(at.hash, [at.number - 1n, ...numbers]).catch((err: unknown) => {
      failed = err;
      return null;
    });
    if (hashes !== null && hashes[0] === parent) {
      this.refused[where] = 0;
      return new Map(numbers.map((n, i) => [n, sure(hashes[i + 1])]));
    }
    // It cannot say it, it answered for another block, or it refused in words we do not know. Whichever: the slower way needs none of this.
    if (++this.refused[where] < CHANCES && at.number - sure(numbers.at(-1)) > FEW) {
      if (failed !== null) throw failed;
      return null;
    }
    return this.walk(at, numbers);
  }

  /** The same, parent by parent. */
  private async walk(at: Place, numbers: readonly bigint[]): Promise<Map<bigint, Hex> | null> {
    const wanted = new Set(numbers);
    const lowest = sure(numbers.at(-1));
    const found = new Map<bigint, Hex>();
    let { number, hash } = at;
    while (number > lowest) {
      if (!this.parents.has(hash)) {
        // By number, several at once, because that is quick. Only one with the right hash is used.
        const next = Array.from({ length: AT_ONCE }, (_, i) => number - BigInt(i)).filter((n) => n > lowest);
        for (const header of await Promise.all(next.map((n) => this.chain.block(n)))) if (header !== null) this.learn(header);
      }
      const parent = await this.parentOf({ number, hash });
      if (parent === null) return null;
      hash = parent;
      number--;
      if (wanted.has(number)) found.set(number, hash);
    }
    return found;
  }
}

/**
 * One line of blocks, each in the past of the next, up to its newest one, `head`. Behind one address there can be several nodes, and while
 * the chain changes they do not all show the same branch. So nothing a node says about a block counts unless that very block, by its hash,
 * is on this line. That goes for old blocks too: a node that is still on a dead branch shows its own ones there.
 *
 * A line never changes. When the chain does, `Lines` makes a new one, and whoever began a question on the old one gets the answer for the
 * old one. All that grows is how much of it we know.
 */
export class Line {
  constructor(
    private readonly ancestry: Ancestry,
    readonly head: Header,
    /** Blocks that are known to be on it. Not all of them: only those that somebody asked about. */
    private readonly known: Map<bigint, Hex>,
  ) {}

  /** Whether this is its newest block. */
  endsAt(block: Place): boolean {
    return this.head.number === block.number && this.head.hash === block.hash;
  }
  /** Whether this block is known to be on it. False also when nobody has asked about it yet: see `at`. */
  has(block: Place): boolean {
    return this.known.get(block.number) === block.hash;
  }
  /** Whether we know already which block with this number is on it. */
  knows(number: bigint): boolean {
    return this.known.has(number);
  }
  /** The hash of its block with this number. Null above its end, or when the node cannot say. */
  async at(number: bigint): Promise<Hex | null> {
    return (await this.look([number])).get(number) ?? null;
  }
  /** The same for many blocks, with as few questions as possible. Those that nobody can say are left out. */
  async look(numbers: readonly bigint[]): Promise<Map<bigint, Hex>> {
    const missing = numbers.filter((n) => !this.known.has(n) && n >= 0n && n < this.head.number);
    const near = missing.filter((n) => this.head.number - n <= KEPT_HASHES);
    if (near.length > 0) await this.ask(this.head, near, 'newest');
    // From the nearest block that is known, so a long way is not jumped again.
    const far = missing.filter((n) => this.head.number - n > KEPT_HASHES);
    if (far.length > 0) {
      const known = [...this.known].sort(([a], [b]) => (a < b ? -1 : 1));
      const groups = new Map<Hex, { from: Place; numbers: bigint[] }>();
      for (const n of far) {
        const [number, hash] = sure(known.find(([k]) => k > n));
        const group = groups.get(hash) ?? { from: { number, hash }, numbers: [] };
        group.numbers.push(n);
        groups.set(hash, group);
      }
      for (const group of groups.values()) await this.ask(group.from, group.numbers, 'older');
    }
    return new Map(numbers.flatMap((n) => (this.known.has(n) ? [[n, sure(this.known.get(n))] as const] : [])));
  }
  private async ask(from: Place, numbers: readonly bigint[], where: 'newest' | 'older'): Promise<void> {
    for (const [number, hash] of (await this.ancestry.past(from, numbers, where)) ?? []) this.known.set(number, hash);
  }

  /** What the line after this one, which has this block as well, need not ask again. */
  knownUpTo(block: Place, final: Block): Map<bigint, Hex> {
    const all = [...this.known].filter(([number]) => number <= block.number);
    const older = all.filter(([number]) => number < final.number);
    return new Map(older.length > REMEMBERED ? all.filter(([number]) => number >= final.number) : all);
  }
}

/** Makes the lines, one after the other. */
export class Lines {
  /** The newest one. Whoever needs more than one answer takes it once and stays with it. */
  now: Line | null = null;
  private readonly ancestry: Ancestry;

  constructor(chain: Chain) {
    this.ancestry = new Ancestry(chain);
  }

  /**
   * The line that ends at `head`, when `from`, a final block of ours, is in its past. `other`: it is not, so `head` is on a branch without
   * `from`. `unknown`: the node could not say. `also`: blocks that will be asked about next. Nothing before `from` is looked up, whatever
   * a node has said about older blocks.
   */
  async prove(from: Block, head: Header, also: readonly bigint[] = []): Promise<Line | 'other' | 'unknown'> {
    if (head.number < from.number) return 'unknown';
    this.ancestry.learn(head);
    const before = this.now;
    const wanted = [...(before === null ? [] : [before.head.number]), ...also].filter((n) => n > from.number);
    const past = await this.ancestry.past(head, [from.number, ...wanted], 'newest');
    if (past === null) return 'unknown';
    if (past.get(from.number) !== from.hash) return 'other';
    // What the last line knew stays when its end is in the past of the new one. Else only what is not newer than `from`.
    const shared = before && (past.get(before.head.number) === before.head.hash ? before.head : before.has(from) ? from : null);
    this.now = new Line(this.ancestry, head, new Map([...(shared ? sure(before).knownUpTo(shared, from) : []), ...past]));
    return this.now;
  }

  /** The hash of the block before this one. Null when the node does not have it. */
  parentOf(block: Place): Promise<Hex | null> {
    return this.ancestry.parentOf(block);
  }
}
