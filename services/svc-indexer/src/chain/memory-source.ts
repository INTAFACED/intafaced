import { createHash } from 'node:crypto';
import { assertValidBlock, type ChainBlock, type ChainEvent, type ChainHead, type ChainSource } from './source.js';

export class MemoryChainSource implements ChainSource {
  #chain: ChainBlock[] = [];

  constructor(
    readonly chainId: number,
    private readonly startHeight = 0,
  ) {}

  async head(): Promise<ChainHead | null> {
    const tip = this.#chain.at(-1);
    return tip ? { height: tip.height, hash: tip.hash } : null;
  }

  async blockAt(height: number): Promise<ChainBlock | null> {
    return this.#chain[height - this.startHeight] ?? null;
  }

  append(events: readonly ChainEvent[] = [], timestamp?: number): ChainBlock {
    const tip = this.#chain.at(-1);
    const height = tip ? tip.height + 1 : this.startHeight;
    const parentHash = tip ? tip.hash : GENESIS_PARENT;
    const ts = timestamp ?? 1_700_000_000 + height * 12;

    const block: ChainBlock = {
      chainId: this.chainId,
      height,
      hash: hashBlock(this.chainId, height, parentHash, ts, events),
      parentHash,
      timestamp: ts,
      events,
    };

    assertValidBlock(block);
    this.#chain.push(block);
    return block;
  }

  appendEmpty(count: number): void {
    for (let i = 0; i < count; i++) this.append([]);
  }

  reorg(forkHeight: number, branch: readonly (readonly ChainEvent[])[], salt = 'reorg'): ChainBlock[] {
    const keep = forkHeight - this.startHeight + 1;
    if (keep < 1 || keep > this.#chain.length) {
      throw new Error(`cannot reorg to height ${forkHeight}: chain holds ${this.#chain.length} block(s)`);
    }
    this.#chain = this.#chain.slice(0, keep);

    const produced: ChainBlock[] = [];
    for (const events of branch) {
      const tip = this.#chain.at(-1)!;
      const height = tip.height + 1;
      const ts = 1_700_000_000 + height * 12;
      const block: ChainBlock = {
        chainId: this.chainId,
        height,
        hash: hashBlock(this.chainId, height, tip.hash, ts, events, salt),
        parentHash: tip.hash,
        timestamp: ts,
        events,
      };
      assertValidBlock(block);
      this.#chain.push(block);
      produced.push(block);
    }
    return produced;
  }

  canonical(): readonly ChainBlock[] {
    return this.#chain;
  }
}

const GENESIS_PARENT = `0x${'0'.repeat(64)}`;

function hashBlock(
  chainId: number,
  height: number,
  parentHash: string,
  timestamp: number,
  events: readonly ChainEvent[],
  salt = '',
): string {
  const digest = createHash('sha256').update(JSON.stringify({ chainId, height, parentHash, timestamp, events, salt })).digest('hex');
  return `0x${digest}`;
}

export class NullChainSource implements ChainSource {
  constructor(readonly chainId: number) {}

  async head(): Promise<ChainHead | null> {
    return null;
  }

  async blockAt(): Promise<ChainBlock | null> {
    return null;
  }
}
