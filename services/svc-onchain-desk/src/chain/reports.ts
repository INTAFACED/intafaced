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
  /** Every block that says it may hold something of ours, and showed nothing, has been asked twice. */
  readonly sure: boolean;
}

/**
 * What happened in blocks, each asked by its hash. A node that does not have the block refuses, and the question goes out again. But one
 * that has the block can still leave out what was reported in it, because it is not done writing that down, and it says nothing about
 * that. The block's own summary does: it says "maybe". So a block that may hold something and shows nothing is asked once more, some time
 * later, before it counts as empty.
 */
export class Reports {
  private readonly empty = new Map<Hex, { readonly first: number; sure: boolean }>();

  constructor(
    private readonly chain: Pick<Chain, 'eventsIn'>,
    private readonly settings: { readonly logsAgainMs: number },
  ) {}

  /** One question for each block, at most. */
  async now(blocks: readonly Asked[]): Promise<Read> {
    const some = blocks.filter((b) => b.mayHold && this.empty.get(b.hash)?.sure !== true);
    const found = await this.ask(some);
    return { events: found.flat(), sure: some.every((b, i) => (found[i]?.length ?? 0) > 0 || this.empty.get(b.hash)?.sure === true) };
  }

  /** The same, and waits until it is sure. */
  async all(blocks: readonly Asked[]): Promise<ChainEvent[]> {
    const events: ChainEvent[] = [];
    let some = blocks.filter((b) => b.mayHold && this.empty.get(b.hash)?.sure !== true);
    for (;;) {
      const found = await this.ask(some);
      events.push(...found.flat());
      some = some.filter((b, i) => (found[i]?.length ?? 0) === 0 && this.empty.get(b.hash)?.sure !== true);
      if (some.length === 0) return events;
      const last = Math.max(...some.map((b) => this.empty.get(b.hash)?.first ?? 0));
      await new Promise((resolve) => setTimeout(resolve, Math.max(1, last + this.settings.logsAgainMs - Date.now())));
    }
  }

  private async ask(blocks: readonly Asked[]): Promise<ChainEvent[][]> {
    const found: ChainEvent[][] = blocks.map(() => []);
    let next = 0;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let i = next++; i < blocks.length; i = next++) {
          const block = must(blocks[i], 'a block to ask about');
          const events = await fromAny(() => this.chain.eventsIn(block));
          found[i] = events;
          this.note(block.hash, events.length === 0);
        }
      }),
    );
    return found;
  }
  private note(hash: Hex, empty: boolean): void {
    if (!empty) return void this.empty.delete(hash);
    const before = this.empty.get(hash);
    if (before !== undefined) before.sure ||= Date.now() - before.first >= this.settings.logsAgainMs;
    else this.empty.set(hash, { first: Date.now(), sure: false });
    // The oldest goes first. Asking it again costs two questions and nothing else.
    if (this.empty.size > REMEMBERED) for (const oldest of this.empty.keys()) return void this.empty.delete(oldest);
  }
}
