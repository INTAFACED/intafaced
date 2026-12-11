import type { BookTop, MarketDataAdapter, PriceLevel } from '@intafaced/venue-contracts';
import { SequencedBookTracker, type DesyncEvent, type TrackerOptions } from './sequenced-book.js';
import { VenueLatencyGrader } from './latency.js';

export interface BookFeedOptions extends TrackerOptions {
  readonly depthLimit?: number;
  readonly maxSnapshotAttempts?: number;
  readonly maxResyncs?: number;
  readonly grader?: VenueLatencyGrader;
  readonly clock?: () => number;
}

const DEFAULTS = { depthLimit: 1_000, maxSnapshotAttempts: 3, maxResyncs: 20 } as const;

export type BookFeedStatus =
  | { readonly kind: 'starting' }
  | { readonly kind: 'live'; readonly sequence: number }
  | { readonly kind: 'resyncing'; readonly desync: DesyncEvent; readonly attempt: number }
  | { readonly kind: 'stopped'; readonly reason: string };

export class MaintainedBook {
  readonly venueId: string;
  readonly symbol: string;
  readonly tracker: SequencedBookTracker;

  #status: BookFeedStatus = { kind: 'starting' };
  #subscription: { close(): Promise<void> } | null = null;
  #stopped = false;
  #resyncs = 0;
  #seedGeneration = 0;

  readonly #adapter: MarketDataAdapter;
  readonly #options: BookFeedOptions & Required<Pick<BookFeedOptions, 'depthLimit' | 'maxSnapshotAttempts' | 'maxResyncs'>>;
  readonly #grader: VenueLatencyGrader | null;
  readonly #clock: () => number;

  constructor(adapter: MarketDataAdapter, symbol: string, options: BookFeedOptions = {}) {
    this.#adapter = adapter;
    this.venueId = adapter.venue.id;
    this.symbol = symbol;
    this.#options = { ...DEFAULTS, ...options };
    this.#grader = options.grader ?? null;
    this.#clock = options.clock ?? Date.now;
    this.tracker = new SequencedBookTracker(adapter.venue.id, symbol, options);
  }

  get status(): BookFeedStatus {
    return this.#status;
  }

  get servable(): boolean {
    return this.tracker.servable && !this.#stopped;
  }

  top(): BookTop | null {
    return this.servable ? this.tracker.top() : null;
  }

  levels(side: 'bids' | 'asks'): PriceLevel[] {
    return this.servable ? this.tracker.levels(side) : [];
  }

  async run(): Promise<BookFeedStatus> {
    const subscription = await this.#adapter.streamBook(this.symbol);
    this.#subscription = subscription;

    // Steps 1 and 2 are already done by the time the first delta is read: the
    // subscription is open and the tracker buffers everything until a snapshot
    // lands. Step 3 runs concurrently with that buffering, on purpose.
    void this.#seed();

    try {
      for await (const delta of subscription.deltas) {
        if (this.#stopped) break;

        const outcome = this.tracker.onDelta(delta);

        if (outcome.kind === 'desynced') {
          this.#resyncs += 1;
          if (this.#resyncs > this.#options.maxResyncs) {
            return this.#stop(
              `${this.venueId}:${this.symbol} desynced ${this.#resyncs} times (${outcome.reason}: ${outcome.detail}) — ` +
                'stopping rather than resnapshot-storming the venue',
            );
          }
          this.#status = {
            kind: 'resyncing',
            desync: this.tracker.lastDesync as DesyncEvent,
            attempt: this.#resyncs,
          };
          void this.#seed();
          continue;
        }

        if (outcome.kind === 'applied') {
          this.#status = { kind: 'live', sequence: outcome.sequence };
        }
      }
    } catch (error) {
      return this.#stop(`${this.venueId}:${this.symbol} stream failed: ${String(error)}`);
    }

    return this.#stopped ? this.#status : this.#stop(`${this.venueId}:${this.symbol} stream ended`);
  }

  async close(): Promise<void> {
    this.#stopped = true;
    await this.#subscription?.close();
  }

  async #seed(): Promise<void> {
    const generation = ++this.#seedGeneration;
    const abandoned = (): boolean => this.#stopped || generation !== this.#seedGeneration;

    for (let attempt = 1; attempt <= this.#options.maxSnapshotAttempts; attempt += 1) {
      if (abandoned()) return;

      let snapshot;
      const started = this.#clock();
      try {
        snapshot = await this.#adapter.snapshotBook(this.symbol, this.#options.depthLimit);
        this.#grader?.observe({ roundTripMs: this.#clock() - started, outcome: 'ok', at: new Date(this.#clock()) });
      } catch (error) {
        this.#grader?.observe({ roundTripMs: this.#clock() - started, outcome: 'error', at: new Date(this.#clock()) });
        if (abandoned()) return;
        if (attempt === this.#options.maxSnapshotAttempts) {
          this.#stop(`${this.venueId}:${this.symbol} could not fetch a snapshot: ${String(error)}`);
        }
        continue;
      }

      if (abandoned()) return;

      const outcome = this.tracker.onSnapshot(snapshot);
      if (outcome.kind === 'applied') {
        this.#status = { kind: 'live', sequence: this.tracker.sequence };
        return;
      }
      if (outcome.kind !== 'snapshot-stale') {
        this.#stop(`${this.venueId}:${this.symbol} snapshot refused: ${JSON.stringify(outcome)}`);
        return;
      }
    }

    if (abandoned()) return;
    this.#stop(
      `${this.venueId}:${this.symbol} could not join the stream after ${this.#options.maxSnapshotAttempts} snapshots — ` +
        'the REST endpoint is lagging its own websocket',
    );
  }

  #stop(reason: string): BookFeedStatus {
    if (this.#status.kind === 'stopped') return this.#status;
    this.#stopped = true;
    this.#status = { kind: 'stopped', reason };
    void this.#subscription?.close().catch(() => undefined);
    return this.#status;
  }
}
