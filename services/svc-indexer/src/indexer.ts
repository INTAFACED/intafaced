import type { ChainSource } from './chain/source.js';
import { finalizedHeightOf, type ProjectionStore, type StoredBlock } from './projection/store.js';
import { withSpan } from './tracing.js';

export class ReorgTooDeepError extends Error {
  constructor(
    readonly headHeight: number,
    readonly floor: number,
  ) {
    super(
      `Reorg deeper than retained history: no common ancestor between height ${headHeight} and ${floor}. ` +
        `The projection cannot be repaired from what is stored — raise INDEXER_FINALITY_DEPTH and re-index from genesis.`,
    );
    this.name = 'ReorgTooDeepError';
  }
}

class ParentUnlinkError extends Error {
  readonly code = 'indexer.parent_unlink' as const;

  constructor(
    readonly headHeight: number,
    readonly headHash: string,
    readonly nextHeight: number,
    readonly nextParentHash: string,
  ) {
    super(
      `Block at height ${nextHeight} does not parent-link to our head ${headHeight} (${headHash.slice(0, 10)}…): ` +
        `observed parent ${nextParentHash.slice(0, 10)}…. Will not project it; next pass will re-probe.`,
    );
    this.name = 'ParentUnlinkError';
  }
}

class MissingBlockError extends Error {
  readonly code = 'indexer.block_missing' as const;

  constructor(
    readonly missingHeight: number,
    readonly tipHeight: number,
  ) {
    super(
      `blockAt(${missingHeight}) returned nothing while the tip is at ${tipHeight}. ` +
        `A hole is not caught-up and is not a reorg — refusing to project or skip it.`,
    );
    this.name = 'MissingBlockError';
  }
}

class StartHeightAboveTipError extends Error {
  readonly code = 'indexer.start_height_above_tip' as const;

  constructor(
    readonly startHeight: number,
    readonly tipHeight: number,
  ) {
    super(
      `startHeight ${startHeight} is above chain tip ${tipHeight} — empty projection would look healthy; ` +
        `lower INDEXER_START_HEIGHT or wait for the chain.`,
    );
    this.name = 'StartHeightAboveTipError';
  }
}

class StartHeightUnavailableError extends Error {
  readonly code = 'indexer.start_height_unavailable' as const;

  constructor(
    readonly startHeight: number,
    readonly tipHeight: number,
  ) {
    super(
      `startHeight ${startHeight} is at or below chain tip ${tipHeight}, but blockAt(${startHeight}) returned nothing — ` +
        `empty projection would look healthy; raise INDEXER_START_HEIGHT to a height the node still serves, or use an archive endpoint.`,
    );
    this.name = 'StartHeightUnavailableError';
  }
}

export interface IndexerDeps {
  readonly source: ChainSource;
  readonly store: ProjectionStore;
  readonly finalityDepth: number;
  readonly batchSize?: number;
  readonly startHeight?: number;
  readonly ingestEnabled: () => boolean;
  readonly onError?: (err: unknown, context: string) => void;
}

export interface SyncResult {
  readonly blocksApplied: number;
  readonly blocksOrphaned: number;
  readonly reorgs: number;
  readonly head: StoredBlock | null;
  readonly caughtUp: boolean;
  readonly idle: 'disabled' | 'no-chain' | 'halted' | null;
}

export interface HaltState {
  readonly reason: string;
  readonly at: Date;
}

export interface SyncFailure {
  readonly code: string | null;
  readonly message: string;
  readonly at: Date;
}

export class Indexer {
  #timer: NodeJS.Timeout | null = null;
  #running = false;
  #halted: HaltState | null = null;
  #lastError: SyncFailure | null = null;

  constructor(private readonly deps: IndexerDeps) {}

  get halted(): HaltState | null {
    return this.#halted;
  }

  get lastError(): SyncFailure | null {
    return this.#lastError;
  }

  resume(): void {
    this.#halted = null;
    this.#lastError = null;
  }

  async sync(): Promise<SyncResult> {
    try {
      const result = await this.#sync();
      if (result.idle !== 'halted') {
        this.#lastError = null;
      }
      return result;
    } catch (err) {
      const code = typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : null;
      this.#lastError = { code, message: (err as Error).message, at: new Date() };
      throw err;
    }
  }

  async #sync(): Promise<SyncResult> {
    if (this.#halted) return idleResult('halted', await this.deps.store.head());
    if (!this.deps.ingestEnabled()) return idleResult('disabled', await this.deps.store.head());

    const chainHead = await this.deps.source.head();
    if (!chainHead) return idleResult('no-chain', await this.deps.store.head());

    const { source, store, batchSize = 200, startHeight = 0 } = this.deps;

    let blocksApplied = 0;
    let blocksOrphaned = 0;
    let reorgs = 0;
    let caughtUp = false;

    for (let step = 0; step < batchSize; step++) {
      if (!this.deps.ingestEnabled()) {
        const h = await store.head();
        return {
          blocksApplied,
          blocksOrphaned,
          reorgs,
          head: h,
          caughtUp,
          idle: 'disabled',
        };
      }

      const head = await store.head();

      if (!head) {
        const first = await source.blockAt(startHeight);
        if (!first) {
          if (chainHead.height < startHeight) {
            throw new StartHeightAboveTipError(startHeight, chainHead.height);
          }
          throw new StartHeightUnavailableError(startHeight, chainHead.height);
        }
        await store.applyBlock(first);
        blocksApplied++;
        continue;
      }

      const atOurHead = await source.blockAt(head.height);
      if (!atOurHead) {
        const tip = await source.head();
        if (tip && tip.height < head.height) {
          blocksOrphaned += await this.#repair(head);
          reorgs++;
          continue;
        }
        throw new MissingBlockError(head.height, tip?.height ?? head.height);
      }
      if (atOurHead.hash !== head.hash) {
        blocksOrphaned += await this.#repair(head);
        reorgs++;
        continue;
      }

      const next = await source.blockAt(head.height + 1);
      if (!next) {
        const tip = await source.head();
        if (tip && tip.height > head.height) {
          throw new MissingBlockError(head.height + 1, tip.height);
        }
        caughtUp = true;
        break;
      }

      if (next.parentHash !== head.hash) {
        const orphaned = await this.#repair(head);
        blocksOrphaned += orphaned;
        reorgs++;
        if (orphaned === 0) {
          throw new ParentUnlinkError(head.height, head.hash, next.height, next.parentHash);
        }
        continue;
      }

      await store.applyBlock(next);
      blocksApplied++;
    }

    const head = await store.head();

    if (head && blocksApplied > 0) {
      const horizon = finalizedHeightOf(head, this.deps.finalityDepth) ?? 0;
      if (horizon > 0) await store.prune(horizon);
    }

    return { blocksApplied, blocksOrphaned, reorgs, head, caughtUp, idle: null };
  }

  async #repair(head: StoredBlock): Promise<number> {
    const fork = await this.#findForkPoint(head.height);
    const outcome = await this.deps.store.unwindTo(fork + 1);
    return outcome.blocksOrphaned;
  }

  async #findForkPoint(fromHeight: number): Promise<number> {
    const earliest = (await this.deps.store.earliestHeight()) ?? 0;
    const floor = Math.max(earliest, fromHeight - this.deps.finalityDepth);

    for (let height = fromHeight; height >= floor; height--) {
      const [stored, onChain] = await Promise.all([this.deps.store.blockAt(height), this.deps.source.blockAt(height)]);
      if (stored && onChain && stored.hash === onChain.hash) return height;
    }

    const err = new ReorgTooDeepError(fromHeight, floor);
    this.#halted = { reason: err.message, at: new Date() };
    throw err;
  }

  start(intervalMs: number): void {
    if (this.#timer) return;
    const tick = () => {
      if (this.#running) return;
      this.#running = true;
      void withSpan('indexer.sync', () => this.sync())
        .catch((err) => this.deps.onError?.(err, 'sync'))
        .finally(() => {
          this.#running = false;
        });
    };
    this.#timer = setInterval(tick, intervalMs);
    this.#timer.unref?.();
    tick();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async stopAndDrain(timeoutMs = 30_000): Promise<void> {
    this.stop();
    const deadline = Date.now() + timeoutMs;
    while (this.#running) {
      if (Date.now() >= deadline) {
        throw new Error(`indexer still running after ${timeoutMs}ms drain`);
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

function idleResult(idle: 'disabled' | 'no-chain' | 'halted', head: StoredBlock | null): SyncResult {
  const caughtUp = idle === 'no-chain';
  return { blocksApplied: 0, blocksOrphaned: 0, reorgs: 0, head, caughtUp, idle };
}
