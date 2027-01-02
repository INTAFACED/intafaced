import type { Hex } from 'viem';
import type { Chain, ChainEvent, Header } from './chain.js';
import { must } from '../must.js';
import { fromAny } from './way.js';

/** Questions in one packet. More at once make a public node refuse. */
const AT_ONCE = 10;
/** Blocks we remember to have been empty. */
const REMEMBERED = 5_000;

export type Asked = Pick<Header, 'number' | 'hash' | 'time' | 'mayHold'>;
export interface Read {
  readonly events: ChainEvent[];
  /** Every block that says it may hold something of ours, and showed nothing, is proven to hold nothing. */
  readonly sure: boolean;
}

/**
 * What happened in blocks, each asked by its hash. A node that does not have the block refuses, and the question goes out again. But one
 * that has the block can still leave out what was reported in it, because it is not done writing that down, and it says nothing about
 * that. The block's own summary does: it says "maybe". So a block that may hold something and shows nothing is asked for everything in it, and
 * counts as empty only when that adds up to its summary. Where it doesn't, it is asked once more, some time later, and then it stays open.
 */
export class Reports {
  private readonly empty = new Map<Hex, { readonly first: number; proven: boolean; asked: boolean }>();

  constructor(
    private readonly chain: Pick<Chain, 'eventsIn' | 'everythingIn'>,
    private readonly settings: { readonly logsAgainMs: number },
  ) {}

  /** One round of questions. */
  async now(blocks: readonly Asked[]): Promise<Read> {
    const some = blocks.filter((b) => b.mayHold && !this.isEmpty(b));
    const found = await this.ask(some);
    return { events: found.flat(), sure: some.every((b, i) => (found[i]?.length ?? 0) > 0 || this.isEmpty(b)) };
  }

  /** The same, and waits a little for what is left out. `open`: the blocks that showed nothing and are not proven to hold nothing. */
  async all(blocks: readonly Asked[]): Promise<{ readonly events: ChainEvent[]; readonly open: ReadonlySet<bigint> }> {
    const events: ChainEvent[] = [];
    const open = new Set<bigint>();
    let some = blocks.filter((b) => b.mayHold && !this.isEmpty(b));
    for (;;) {
      const found = await this.ask(some);
      events.push(...found.flat());
      some = some.filter((b, i) => (found[i]?.length ?? 0) === 0 && !this.isEmpty(b));
      for (const block of some) if (this.empty.get(block.hash)?.asked === true) open.add(block.number);
      some = some.filter((b) => !open.has(b.number));
      if (some.length === 0) return { events, open };
      const last = Math.max(...some.map((b) => this.empty.get(b.hash)?.first ?? 0));
      await new Promise((resolve) => setTimeout(resolve, Math.max(1, last + this.settings.logsAgainMs - Date.now())));
    }
  }

  private isEmpty(block: Asked): boolean {
    return this.empty.get(block.hash)?.proven === true;
  }
  private async ask(blocks: readonly Asked[]): Promise<ChainEvent[][]> {
    const found: ChainEvent[][] = blocks.map(() => []);
    let next = 0;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let i = next++; i < blocks.length; i = next++) {
          const block = must(blocks[i], 'a block to ask about');
          const events = await fromAny(() => this.chain.eventsIn(block));
          // Whoever can't say everything has proven nothing.
          const all = events.length > 0 ? events : await this.chain.everythingIn(block).catch(() => null);
          found[i] = all ?? [];
          this.note(block.hash, all);
        }
      }),
    );
    return found;
  }
  /** `all`: everything in it. Null when nobody can say that yet. */
  private note(hash: Hex, all: readonly ChainEvent[] | null): void {
    if (all !== null && all.length > 0) return void this.empty.delete(hash);
    const before = this.empty.get(hash);
    if (before === undefined) this.empty.set(hash, { first: Date.now(), proven: all !== null, asked: false });
    else {
      before.proven ||= all !== null;
      before.asked ||= Date.now() - before.first >= this.settings.logsAgainMs;
    }
    // The oldest goes first. Asking it again costs a few questions and nothing else.
    if (this.empty.size > REMEMBERED) for (const oldest of this.empty.keys()) return void this.empty.delete(oldest);
  }
}
