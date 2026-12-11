import { isPublishedDepthLimit } from '../depth-limit.js';
import { DEPTH_VENUE_HALTED, type MatchingTradingResumeEvidence, type DepthMatchingTradingCode } from '../matching-trading.js';
import { withWsSpan } from '../tracing.js';
import type { DepthHub, HubLogger } from './hub.js';
import type { NativeL3Hub } from './l3-hub.js';
import type { DepthSnapshot } from '@intafaced/market-data';
import { DepthNoBookError, type DepthSource } from './source.js';
import type { VenueBookPush } from './venue-push.js';

interface PrivateMatchingProbe {
  readonly connections: () => number;
  readonly markDown: () => void;
  readonly markUp: () => void;
  readonly markTrading?: (marketId: string, code: DepthMatchingTradingCode | null, confirmedOpen?: MatchingTradingResumeEvidence) => void;
}

export interface DepthPollerOptions {
  readonly intervalMs: number;
  readonly depthLimit: number | undefined;
  readonly marketsRefreshMs: number;
  readonly probePrivate?: PrivateMatchingProbe;
  readonly l3Hub?: NativeL3Hub;
  readonly push?: { readonly books: VenueBookPush; readonly engine: DepthSource };
}

export class DepthPoller {
  readonly #source: DepthSource;
  readonly #hub: DepthHub;
  readonly #options: DepthPollerOptions;
  readonly #log: HubLogger;

  #timer: ReturnType<typeof setInterval> | null = null;
  #marketsTimer: ReturnType<typeof setInterval> | null = null;
  #ticking = false;

  constructor(source: DepthSource, hub: DepthHub, options: DepthPollerOptions, log: HubLogger) {
    this.#source = source;
    this.#hub = hub;
    this.#options = options;
    this.#log = log;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), this.#options.intervalMs);
    this.#timer.unref?.();
    if (this.#options.marketsRefreshMs > 0) {
      this.#marketsTimer = setInterval(() => {
        void this.#hub.refreshMarkets().catch((err: unknown) => {
          this.#log.warn({ err: String(err) }, 'ws: market list refresh failed — serving the last known list');
        });
      }, this.#options.marketsRefreshMs);
      this.#marketsTimer.unref?.();
    }
  }

  stop(): void {
    this.#options.push?.books.stop();
    if (this.#timer) clearInterval(this.#timer);
    if (this.#marketsTimer) clearInterval(this.#marketsTimer);
    this.#timer = null;
    this.#marketsTimer = null;
  }

  async tick(): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const markets = this.#hub.activeMarkets;
      const limit = this.#options.depthLimit;
      const push = this.#options.push;
      if (isPublishedDepthLimit(limit)) {
        push?.books.want(markets, limit);
        await Promise.all(
          markets.map(async (marketId) => {
            const mode = push?.books.mode(marketId);
            if (push && mode !== 'engine') {
              const last = push.books.last(marketId);
              if (mode === 'push' && last) this.#ingest(marketId, last);
              return;
            }
            const source = push ? push.engine : this.#source;
            try {
              await withWsSpan('ws.depth.poll', { marketId, connections: this.#hub.connections }, async () => {
                const snapshot = await source.snapshot(marketId, limit);
                this.#hub.noteMatchingTrading(
                  marketId,
                  this.#source.trading?.(marketId) ?? null,
                  this.#source.tradingOpenEvidence?.(marketId) ?? false,
                );
                this.#hub.ingest(snapshot);
              });
            } catch (err) {
              if (err instanceof DepthNoBookError) this.#hub.noteMatchingReachable(marketId);
              else this.#hub.markEngineUnavailable(marketId);
              this.#log.warn({ marketId, err: String(err) }, 'ws: depth poll failed');
            }
          }),
        );
      }
      await this.#options.l3Hub?.tick();
      await this.#probePrivateMatching();
    } finally {
      this.#ticking = false;
    }
  }

  #ingest(marketId: string, snapshot: DepthSnapshot): void {
    this.#hub.noteMatchingTrading(
      marketId,
      this.#source.trading?.(marketId) ?? null,
      this.#source.tradingOpenEvidence?.(marketId) ?? false,
    );
    this.#hub.ingest(snapshot);
  }

  pushed(snapshot: DepthSnapshot): void {
    this.#ingest(snapshot.marketId, snapshot);
  }

  pushDown(marketId: string, err: Error): void {
    if (err instanceof DepthNoBookError) this.#hub.noteMatchingReachable(marketId);
    else this.#hub.markEngineUnavailable(marketId);
  }

  async #probePrivateMatching(): Promise<void> {
    const probe = this.#options.probePrivate;
    if (!probe || probe.connections() === 0) return;
    if (this.#hub.activeMarkets.length > 0) return;
    try {
      const ids = await this.#source.markets();
      probe.markUp();
      if (probe.markTrading) {
        const venueHalted = this.#source.venueHalted?.() === true;
        probe.markTrading('*', venueHalted ? DEPTH_VENUE_HALTED : null, this.#source.tradingOpenEvidence?.('*') ?? false);
        for (const id of ids) {
          const code = this.#source.trading?.(id) ?? null;
          if (code === DEPTH_VENUE_HALTED) continue;
          probe.markTrading(id, code, this.#source.tradingOpenEvidence?.(id) ?? false);
        }
      }
    } catch (err) {
      probe.markDown();
      this.#log.warn({ err: String(err) }, 'ws: matching probe for private stream failed — disclosing orders.engine_unavailable');
    }
  }
}
