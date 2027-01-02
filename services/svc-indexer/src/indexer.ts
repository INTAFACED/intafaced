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

const PRUNE_EVERY_BLOCKS = 30;
const IDLE_POLL_MAX_MS = 5_000;
/** So long after the chain's end was last reached the list still counts as up to date: several turns of an idle reader fit into it. */
const REACHED_MS = 30_000;
const VERIFIED_PASS = { verified: true } as const;

export class Indexer {
  #timer: NodeJS.Timeout | null = null;
  #running = false;
  #started = false;
  #baseIntervalMs = 0;
  #currentIntervalMs = 0;
  #idleStreak = 0;
  #halted: HaltState | null = null;
  #lastError: SyncFailure | null = null;
  #lastPrunedHorizon: number | null = null;
  #reachedAt: number | null = null;

  constructor(private readonly deps: IndexerDeps) {}

  get halted(): HaltState | null {
    return this.#halted;
  }

  get lastError(): SyncFailure | null {
    return this.#lastError;
  }

  /** Blocks may be missing at the end: the chain's end wasn't reached lately, or not yet since the start. */
  get behind(): boolean {
    return this.#reachedAt === null || Date.now() - this.#reachedAt > REACHED_MS;
  }

  resume(): void {
    this.#halted = null;
    this.#lastError = null;
    if (this.#started && this.#currentIntervalMs > this.#baseIntervalMs) {
      this.#idleStreak = 0;
      this.#currentIntervalMs = this.#baseIntervalMs;
      if (!this.#running) this.#schedule(0);
    }
  }

  async sync(): Promise<SyncResult> {
    try {
      const result = await this.#sync();
      if (result.caughtUp && result.idle === null) this.#reachedAt = Date.now();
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

    let head = await store.head();
    if (head && head.height === chainHead.height && head.hash === chainHead.hash) {
      return { blocksApplied: 0, blocksOrphaned: 0, reorgs: 0, head, caughtUp: true, idle: null };
    }

    let blocksApplied = 0;
    let eventsApplied = 0;
    let blocksOrphaned = 0;
    let reorgs = 0;
    let caughtUp = false;

    for (let step = 0; step < batchSize; step++) {
      if (!this.deps.ingestEnabled()) {
        return {
          blocksApplied,
          blocksOrphaned,
          reorgs,
          head: await store.head(),
          caughtUp,
          idle: 'disabled',
        };
      }

      if (!head) {
        const first = await source.blockAt(startHeight, VERIFIED_PASS);
        if (!first) {
          if (chainHead.height < startHeight) {
            throw new StartHeightAboveTipError(startHeight, chainHead.height);
          }
          throw new StartHeightUnavailableError(startHeight, chainHead.height);
        }
        await store.applyBlock(first);
        blocksApplied++;
        eventsApplied += first.events.length;
        head = {
          chainId: first.chainId,
          height: first.height,
          hash: first.hash,
          parentHash: first.parentHash,
          blockTime: new Date(first.timestamp * 1000),
          status: 'canonical',
          eventCount: first.events.length,
        };
        if (first.height === chainHead.height && first.hash === chainHead.hash) {
          caughtUp = true;
          break;
        }
        continue;
      }

      if (head.height >= chainHead.height) {
        const atOurHead = await source.blockAt(head.height, VERIFIED_PASS);
        if (!atOurHead) {
          const tip = await source.head();
          if (tip && tip.height < head.height) {
            blocksOrphaned += await this.#repair(head);
            reorgs++;
            head = await store.head();
            continue;
          }
          throw new MissingBlockError(head.height, tip?.height ?? head.height);
        }
        if (atOurHead.hash !== head.hash) {
          blocksOrphaned += await this.#repair(head);
          reorgs++;
          head = await store.head();
          continue;
        }
        const next = await source.blockAt(head.height + 1, VERIFIED_PASS);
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
          head = await store.head();
          continue;
        }
        await store.applyBlock(next);
        blocksApplied++;
        eventsApplied += next.events.length;
        head = {
          chainId: next.chainId,
          height: next.height,
          hash: next.hash,
          parentHash: next.parentHash,
          blockTime: new Date(next.timestamp * 1000),
          status: 'canonical',
          eventCount: next.events.length,
        };
        continue;
      }

      const next = await source.blockAt(head.height + 1, VERIFIED_PASS);
      if (!next) {
        const atOurHead = await source.blockAt(head.height, VERIFIED_PASS);
        if (!atOurHead) {
          const tip = await source.head();
          if (tip && tip.height < head.height) {
            blocksOrphaned += await this.#repair(head);
            reorgs++;
            head = await store.head();
            continue;
          }
          throw new MissingBlockError(head.height, tip?.height ?? head.height);
        }
        if (atOurHead.hash !== head.hash) {
          blocksOrphaned += await this.#repair(head);
          reorgs++;
          head = await store.head();
          continue;
        }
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
        head = await store.head();
        continue;
      }

      await store.applyBlock(next);
      blocksApplied++;
      eventsApplied += next.events.length;
      head = {
        chainId: next.chainId,
        height: next.height,
        hash: next.hash,
        parentHash: next.parentHash,
        blockTime: new Date(next.timestamp * 1000),
        status: 'canonical',
        eventCount: next.events.length,
      };
      if (next.height === chainHead.height && next.hash === chainHead.hash) {
        caughtUp = true;
        break;
      }
    }

    if (reorgs > 0) this.#lastPrunedHorizon = null;

    if (head && blocksApplied > 0) {
      const horizon = finalizedHeightOf(head, this.deps.finalityDepth) ?? 0;
      const shouldPrune =
        horizon > 0 && (eventsApplied > 0 || this.#lastPrunedHorizon === null || horizon - this.#lastPrunedHorizon >= PRUNE_EVERY_BLOCKS);
      if (shouldPrune) {
        await store.prune(horizon);
        this.#lastPrunedHorizon = horizon;
      }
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
      const [stored, onChain] = await Promise.all([this.deps.store.blockAt(height), this.deps.source.blockAt(height, VERIFIED_PASS)]);
      if (stored && onChain && stored.hash === onChain.hash) return height;
    }

    const err = new ReorgTooDeepError(fromHeight, floor);
    this.#halted = { reason: err.message, at: new Date() };
    throw err;
  }

  #schedule(delayMs: number): void {
    if (!this.#started) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#tick();
    }, delayMs);
    this.#timer.unref?.();
  }

  #tick(): void {
    if (!this.#started || this.#running) return;
    this.#running = true;
    const maxIdleMs = Math.max(this.#baseIntervalMs, IDLE_POLL_MAX_MS);
    void withSpan('indexer.sync', () => this.sync())
      .then(
        (res) => {
          const idle = res.blocksApplied === 0 && res.blocksOrphaned === 0 && res.reorgs === 0 && (res.caughtUp || res.idle !== null);
          if (idle) {
            this.#idleStreak += 1;
            this.#currentIntervalMs = this.#idleStreak >= 2 ? Math.min(this.#currentIntervalMs * 2, maxIdleMs) : this.#baseIntervalMs;
          } else {
            this.#idleStreak = 0;
            this.#currentIntervalMs = this.#baseIntervalMs;
          }
        },
        (err: unknown) => {
          this.deps.onError?.(err, 'sync');
          this.#idleStreak = 0;
          this.#currentIntervalMs = this.#baseIntervalMs;
        },
      )
      .finally(() => {
        this.#running = false;
        if (this.#started) this.#schedule(this.#currentIntervalMs);
      });
  }

  start(intervalMs: number): void {
    if (this.#started) return;
    this.#started = true;
    this.#baseIntervalMs = intervalMs;
    this.#currentIntervalMs = intervalMs;
    this.#idleStreak = 0;
    this.#tick();
  }

  stop(): void {
    this.#started = false;
    if (this.#timer) clearTimeout(this.#timer);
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
