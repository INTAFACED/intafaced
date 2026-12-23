import { isPublishedDepthLimit } from '../depth-limit.js';
import { withWsSpan } from '../tracing.js';
import type { DepthHub, HubLogger } from './hub.js';
import type { DepthSnapshot } from '@intafaced/market-data';
import { DepthNoBookError, type DepthSource } from './source.js';
import type { VenueBookPush } from './venue-push.js';

export interface DepthPollerOptions {
  readonly intervalMs: number;
  readonly depthLimit: number | undefined;
  readonly marketsRefreshMs: number;
  readonly push?: { readonly books: Pick<VenueBookPush, 'want' | 'mode' | 'last' | 'stop'> };
}

export class DepthPoller {
  readonly #source: DepthSource;
  readonly #hub: DepthHub;
  readonly #options: DepthPollerOptions;
  readonly #log: HubLogger;

  #timer: ReturnType<typeof setInterval> | null = null;
  #marketsTimer: ReturnType<typeof setInterval> | null = null;
  #ticking = false;
  readonly #ingestedPush = new Map<string, DepthSnapshot>();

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
              if (mode === 'push' && last) {
                if (this.#ingestedPush.get(marketId) !== last || this.#hub.bookFor(marketId) === undefined) {
                  this.#ingestedPush.set(marketId, last);
                  this.#hub.ingest(last);
                } else {
                  this.#hub.repairLagging(marketId);
                }
              }
              return;
            }
            try {
              await withWsSpan('ws.depth.poll', { marketId, connections: this.#hub.connections }, async () => {
                this.#hub.ingest(await this.#source.snapshot(marketId, limit));
              });
            } catch (err) {
              if (err instanceof DepthNoBookError) this.#hub.noteReachable(marketId);
              else this.#hub.markEngineUnavailable(marketId);
              this.#log.warn({ marketId, err: String(err) }, 'ws: depth poll failed');
            }
          }),
        );
      }
    } finally {
      this.#ticking = false;
    }
  }

  pushed(snapshot: DepthSnapshot): void {
    this.#ingestedPush.set(snapshot.marketId, snapshot);
    this.#hub.ingest(snapshot);
  }

  pushDown(marketId: string, err: Error): void {
    this.#ingestedPush.delete(marketId);
    if (err instanceof DepthNoBookError) this.#hub.noteReachable(marketId);
    else this.#hub.markEngineUnavailable(marketId);
  }
}
