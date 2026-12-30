import type { Chain, Header } from './chain.js';
import { Line } from './line.js';
import { FINAL_SECONDS } from './network.js';

/** A node that is slow with its final block holds up nothing for longer than this. */
const PATIENCE_MS = 5_000;

/**
 * The newest block that is proven to come after what we know. A node that stands still names an old one, and that is no news. Everything
 * that belongs together is then asked at this block, by its hash, so a node that does not have it refuses and does not answer from an
 * older one.
 */
export class Newest {
  private at: Header | null = null;
  private readonly line: Line;

  constructor(
    private readonly chain: Pick<Chain, 'latest' | 'final' | 'block'>,
    /** Whether a block comes after the final one we know, parent by parent. False when that can't be told. */
    private readonly follows: (head: Header) => Promise<boolean>,
  ) {
    this.line = new Line(chain);
  }

  /** Null as long as none was proven. Later the last one stays until there is a newer one. */
  async block(): Promise<Header | null> {
    let head = await this.chain.latest();
    // One that stands still behind our address knows nothing newer. The next question may go to another, and a stop waits for the answer.
    const old = ({ time, number }: Header) => this.at !== null && time <= this.at.time && number <= this.at.number;
    for (let more = 2; more > 0 && old(head); more--) head = await this.chain.latest();
    // By their own time and not only by their numbers: when the chain replaces blocks, the new ones can be fewer. And one that has the
    // same number or a higher one without being younger does not come after ours. So ours is gone, and it would never answer again.
    if (this.at !== null && head.time <= this.at.time && head.number < this.at.number) return this.at;
    const no = () => false;
    if ((await this.follows(head).catch(no)) || (await this.byFinal(head).catch(no))) this.at = head;
    return this.at;
  }

  /** After a long absence our own copy is far behind. The network's final block is not. */
  private async byFinal(head: Header): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), PATIENCE_MS)));
    const final = await Promise.race([this.chain.final(), late]).finally(() => clearTimeout(timer));
    return final !== null && head.time - final.time >= FINAL_SECONDS && (await this.line.prove(final, head)) === 'proven';
  }
}
