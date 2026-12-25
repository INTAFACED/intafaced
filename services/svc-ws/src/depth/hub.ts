import { formatAmount } from '@intafaced/ledger-client/money';
import {
  bookFromSnapshot,
  diffDepth,
  type DepthBook,
  type DepthDelta,
  type DepthSide,
  type DepthSnapshot,
  type WireLevel,
} from '@intafaced/market-data';
import { resolveWsCopy, WS_COPY } from '../copy.js';
import { isPublishedDepthLimit } from '../depth-limit.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { isPublishedMaxLagTicks } from '../max-lag-ticks.js';
import type { MarketRegistry } from './registry.js';
import { bookIsCrossed } from './crossed.js';
import { DepthNoBookError, type DepthSource } from './source.js';

function sidesEqual(a: DepthSide, b: DepthSide): boolean {
  if (a.size !== b.size) return false;
  for (const [price, qty] of a) {
    if (b.get(price) !== qty) return false;
  }
  return true;
}

export interface DepthSink {
  readonly bufferedBytes: number;
  send(frame: string): void;
  close(code: number, reason: string): void;
}

export const CLOSE_POLICY = 1008;
export const CLOSE_TRY_LATER = 1013;
export const CLOSE_GOING_AWAY = 1001;
const MISS_REFRESH_COOLDOWN_MS = 1_000;

export const DEPTH_ENGINE_UNAVAILABLE = 'depth.engine_unavailable' as const;

export interface DepthEngineStatusFrame {
  readonly type: 'status';
  readonly code: typeof DEPTH_ENGINE_UNAVAILABLE;
  readonly marketId: string;
}

export function depthEngineUnavailableFrame(marketId: string): string {
  const frame: DepthEngineStatusFrame = { type: 'status', code: DEPTH_ENGINE_UNAVAILABLE, marketId };
  return JSON.stringify(frame);
}

export interface DepthHubOptions {
  readonly depthLimit: number | undefined;
  readonly highWaterBytes: number | undefined;
  readonly maxLagTicks: number | undefined;
  readonly maxConnections: number | undefined;
  readonly muxMaxConnections?: number | undefined;
  readonly marketsRefreshMs: number;
  readonly registry?: MarketRegistry;
  readonly maxPendingDeltas?: number;
  readonly coalesceMs?: number;
  readonly clock?: () => number;
  readonly onWatched?: (markets: readonly string[]) => void;
}

export interface HubLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

interface Subscription {
  readonly marketId: string;
  readonly sink: DepthSink;
  readonly mux: boolean;
  pending: DepthDelta[] | null;
  readonly since: number | null;
  lagTicks: number;
  lagging: boolean;
  verified: boolean;
  closed: boolean;
}

export function toSnapshot(book: DepthBook): DepthSnapshot {
  const side = (levels: DepthBook['bids']): WireLevel[] => [...levels].map(([price, qty]) => [price, formatAmount(qty)] as WireLevel);
  return { type: 'snapshot', marketId: book.marketId, sequence: book.sequence, bids: side(book.bids), asks: side(book.asks) };
}

export function snapshotHasRestingDepth(snapshot: DepthSnapshot): boolean {
  const book = bookFromSnapshot(snapshot);
  return book.bids.size > 0 || book.asks.size > 0;
}

function bookHasRestingDepth(book: DepthBook): boolean {
  return book.bids.size > 0 || book.asks.size > 0;
}

interface CoalesceWindow {
  readonly timer: ReturnType<typeof setTimeout>;
  pending: DepthBook | null;
}

const NO_LOG: HubLogger = { info: () => undefined, warn: () => undefined };

export class DepthHub {
  readonly #source: DepthSource;
  readonly #registry: MarketRegistry;
  readonly #options: Required<Omit<DepthHubOptions, 'registry' | 'muxMaxConnections' | 'onWatched'>>;
  readonly #log: HubLogger;
  readonly #muxMax: number | undefined;
  readonly #onWatched: ((markets: readonly string[]) => void) | undefined;

  readonly #subscriptions = new Set<Subscription>();
  readonly #connectionListeners = new Set<(count: number) => void>();
  readonly #watchedListeners = new Set<(markets: readonly string[]) => void>();
  #watched = '';
  readonly #books = new Map<string, DepthBook>();
  readonly #coalesce = new Map<string, CoalesceWindow>();
  readonly #recent = new Map<string, DepthDelta[]>();
  #resumes = 0;
  readonly #seeding = new Map<string, Promise<void>>();

  #knownMarkets: ReadonlySet<string> = new Set();
  #missRefreshAt = 0;
  #marketsInFlight: Promise<void> | null = null;

  #droppedFrames = 0;
  #evictions = 0;
  #repairs = 0;
  readonly #unavailable = new Set<string>();

  constructor(source: DepthSource, options: DepthHubOptions, log: HubLogger = NO_LOG) {
    const { registry, muxMaxConnections, onWatched, ...rest } = options;
    this.#muxMax = muxMaxConnections;
    this.#onWatched = onWatched;
    this.#source = source;
    this.#registry = registry ?? source;
    this.#options = { maxPendingDeltas: 512, coalesceMs: 0, clock: Date.now, ...rest };
    this.#log = log;
  }

  get connections(): number {
    return this.#subscriptions.size;
  }

  onConnectionsChange(listener: (count: number) => void): () => void {
    this.#connectionListeners.add(listener);
    return () => {
      this.#connectionListeners.delete(listener);
    };
  }

  onWatchedChange(listener: (markets: readonly string[]) => void): () => void {
    if (!this.#onWatched && this.#watchedListeners.size === 0) {
      this.#watched = this.activeMarkets.sort().join('\n');
    }
    this.#watchedListeners.add(listener);
    return () => {
      this.#watchedListeners.delete(listener);
    };
  }

  #notifyConnections(): void {
    const count = this.#subscriptions.size;
    for (const listener of this.#connectionListeners) listener(count);
  }

  #noteWatched(): void {
    if (!this.#onWatched && this.#watchedListeners.size === 0) return;
    const markets = this.activeMarkets.sort();
    const key = markets.join('\n');
    if (key === this.#watched) return;
    this.#watched = key;
    this.#onWatched?.(markets);
    for (const listener of this.#watchedListeners) listener(markets);
  }

  get muxConnections(): number {
    return this.#seats(true);
  }

  get muxMaxConnections(): number | undefined {
    return this.#muxMax;
  }

  #seats(mux: boolean): number {
    let n = 0;
    for (const sub of this.#subscriptions) if (sub.mux === mux) n += 1;
    return n;
  }

  get maxConnections(): number | undefined {
    return this.#options.maxConnections;
  }

  get activeMarkets(): string[] {
    const active = new Set<string>();
    for (const sub of this.#subscriptions) if (!sub.closed && sub.verified) active.add(sub.marketId);
    return [...active];
  }

  get matchingAvailable(): boolean {
    return this.#unavailable.size === 0;
  }

  get engineCode(): typeof DEPTH_ENGINE_UNAVAILABLE | null {
    return this.matchingAvailable ? null : DEPTH_ENGINE_UNAVAILABLE;
  }

  isEngineUnavailable(marketId: string): boolean {
    return this.#unavailable.has(marketId);
  }

  get stats(): {
    connections: number;
    books: number;
    droppedFrames: number;
    evictions: number;
    repairs: number;
    resumes: number;
    matchingAvailable: boolean;
    code: typeof DEPTH_ENGINE_UNAVAILABLE | null;
  } {
    return {
      connections: this.#subscriptions.size,
      books: this.#books.size,
      droppedFrames: this.#droppedFrames,
      evictions: this.#evictions,
      repairs: this.#repairs,
      resumes: this.#resumes,
      matchingAvailable: this.matchingAvailable,
      code: this.engineCode,
    };
  }

  get knownMarkets(): readonly string[] {
    return [...this.#knownMarkets].sort();
  }

  attach(marketId: string, sink: DepthSink, options: { readonly mux?: boolean; readonly since?: number | null } = {}): (() => void) | null {
    const mux = options.mux === true;
    const since = typeof options.since === 'number' && Number.isSafeInteger(options.since) && options.since >= 0 ? options.since : null;
    if (!isPublishedDepthLimit(this.#options.depthLimit)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.depthLimitUnset));
      return null;
    }
    if (!isPublishedHighWaterBytes(this.#options.highWaterBytes)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.highWaterBytesUnset));
      return null;
    }
    if (!isPublishedMaxLagTicks(this.#options.maxLagTicks)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.maxLagTicksUnset));
      return null;
    }
    const max = mux ? this.#muxMax : this.#options.maxConnections;
    if (!isPublishedConnectionCeiling(max)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(mux ? WS_COPY.muxMaxSeatsUnset : WS_COPY.maxConnectionsUnset));
      return null;
    }
    if (this.#seats(mux) >= max) {
      sink.close(CLOSE_TRY_LATER, resolveWsCopy(WS_COPY.atCapacity));
      return null;
    }

    const sub: Subscription = {
      marketId,
      sink,
      mux,
      pending: [],
      since,
      lagTicks: 0,
      lagging: false,
      verified: this.#knownMarkets.has(marketId),
      closed: false,
    };
    this.#subscriptions.add(sub);
    if (sub.verified) this.#noteWatched();
    this.#notifyConnections();
    void this.#open(sub);

    return () => {
      sub.closed = true;
      const removed = this.#subscriptions.delete(sub);
      this.#forgetIdleBook(marketId);
      if (removed) {
        this.#noteWatched();
        this.#notifyConnections();
      }
    };
  }

  async #open(sub: Subscription): Promise<void> {
    try {
      if (!(await this.ensureKnownMarket(sub.marketId))) {
        this.#evict(sub, CLOSE_POLICY, resolveWsCopy(WS_COPY.unknownMarket));
        return;
      }
      if (sub.closed) return;
      if (!sub.verified) {
        sub.verified = true;
        this.#noteWatched();
      }

      if (!this.#books.has(sub.marketId)) await this.#seed(sub.marketId);
      if (sub.closed) {
        this.#forgetIdleBook(sub.marketId);
        return;
      }

      if (!this.#books.has(sub.marketId)) {
        if (this.isEngineUnavailable(sub.marketId)) {
          this.#write(sub, depthEngineUnavailableFrame(sub.marketId));
        }
        return;
      }

      if (this.isEngineUnavailable(sub.marketId)) {
        this.#write(sub, depthEngineUnavailableFrame(sub.marketId));
        return;
      }

      if (sub.pending !== null) this.#flush(sub);
    } catch (err) {
      this.#evict(sub, CLOSE_TRY_LATER, err instanceof Error ? err.message : 'depth unavailable');
    }
  }

  async ensureKnownMarket(marketId: string): Promise<boolean> {
    if (this.#knownMarkets.has(marketId)) return true;

    if (this.#marketsInFlight) {
      await this.#marketsInFlight;
      if (this.#knownMarkets.has(marketId)) return true;
    }

    const now = this.#options.clock();
    const cooldownMs = Math.min(this.#options.marketsRefreshMs, MISS_REFRESH_COOLDOWN_MS);
    if (this.#missRefreshAt !== 0 && now - this.#missRefreshAt < cooldownMs) {
      if (this.#marketsInFlight) {
        await this.#marketsInFlight;
        return this.#knownMarkets.has(marketId);
      }
      return false;
    }

    this.#missRefreshAt = now;
    try {
      await this.refreshMarkets();
    } catch (err) {
      this.#missRefreshAt = 0;
      throw err;
    }
    const found = this.#knownMarkets.has(marketId);
    if (found) this.#missRefreshAt = 0;
    return found;
  }

  async refreshMarkets(): Promise<void> {
    const inFlight = this.#marketsInFlight;
    if (inFlight) return inFlight;

    const run = (async () => {
      try {
        const markets = await this.#registry.markets();
        this.#knownMarkets = new Set(markets);
      } finally {
        this.#marketsInFlight = null;
      }
    })();
    this.#marketsInFlight = run;
    return run;
  }

  async #seed(marketId: string): Promise<void> {
    const inFlight = this.#seeding.get(marketId);
    if (inFlight) return inFlight;

    const run = (async () => {
      try {
        const limit = this.#options.depthLimit;
        if (!isPublishedDepthLimit(limit)) return;
        const snapshot = await this.#source.snapshot(marketId, limit);
        const existing = this.#coalesce.get(marketId)?.pending ?? this.#books.get(marketId);
        if (existing !== undefined && existing.sequence > snapshot.sequence) {
          this.#log.warn(
            { marketId, seedSequence: snapshot.sequence, bookSequence: existing.sequence },
            'ws: seed snapshot older than current book — skipped',
          );
          return;
        }
        this.ingest(snapshot);
      } catch (err) {
        if (!(err instanceof DepthNoBookError)) this.#unavailable.add(marketId);
        this.#log.warn(
          { marketId, err: err instanceof Error ? err.message : String(err) },
          err instanceof DepthNoBookError
            ? 'ws: depth seed — the market holds no book (absence, not a lost source)'
            : 'ws: depth seed failed — disclosing depth.engine_unavailable; the poll replaces it when the source recovers',
        );
      } finally {
        this.#seeding.delete(marketId);
      }
    })();
    this.#seeding.set(marketId, run);
    return run;
  }

  #clearCoalesce(marketId: string): void {
    const window = this.#coalesce.get(marketId);
    if (!window) return;
    clearTimeout(window.timer);
    this.#coalesce.delete(marketId);
  }

  #armCoalesce(marketId: string): void {
    const ms = this.#options.coalesceMs;
    if (!Number.isFinite(ms) || ms <= 0 || !this.#hasLiveSubscriber(marketId)) return;
    this.#clearCoalesce(marketId);
    const timer = setTimeout(() => this.#flushCoalesce(marketId), ms);
    timer.unref?.();
    this.#coalesce.set(marketId, { timer, pending: null });
  }

  #flushCoalesce(marketId: string): void {
    const window = this.#coalesce.get(marketId);
    if (!window) return;
    this.#coalesce.delete(marketId);
    const next = window.pending;
    if (!next || !this.#hasLiveSubscriber(marketId) || this.isEngineUnavailable(marketId)) return;
    const emitted = this.#books.get(marketId);
    if (!emitted) {
      if (bookHasRestingDepth(next)) {
        this.#books.set(marketId, next);
        this.#fanOut(next, null);
      }
      return;
    }
    if (next.sequence <= emitted.sequence) return;
    const delta = diffDepth(emitted, next);
    this.#books.set(marketId, next);
    this.#fanOut(next, delta);
    this.#armCoalesce(marketId);
  }

  #forgetIdleBook(marketId: string): void {
    if (this.#hasLiveSubscriber(marketId)) return;
    this.#clearCoalesce(marketId);
    this.#books.delete(marketId);
    this.#recent.delete(marketId);
  }

  #hasLiveSubscriber(marketId: string): boolean {
    for (const sub of this.#subscriptions) if (!sub.closed && sub.marketId === marketId) return true;
    return false;
  }

  ingest(snapshot: DepthSnapshot): DepthDelta | null {
    this.#unavailable.delete(snapshot.marketId);
    if (!this.#hasLiveSubscriber(snapshot.marketId)) return null;
    const emitted = this.#books.get(snapshot.marketId);
    const window = this.#coalesce.get(snapshot.marketId);
    const latest = window?.pending ?? emitted;
    const next = bookFromSnapshot(snapshot);
    if (bookIsCrossed(next)) {
      this.#log.warn({ marketId: snapshot.marketId, sequence: snapshot.sequence }, 'ws: crossed book withheld — not offered as live');
      return null;
    }
    if (!emitted && !bookHasRestingDepth(next)) {
      return null;
    }

    if (!emitted) {
      this.#clearCoalesce(snapshot.marketId);
      this.#books.set(snapshot.marketId, next);
      this.#fanOut(next, null);
      return null;
    }

    const compareBase = latest ?? emitted;
    if (next.sequence < compareBase.sequence) {
      this.#log.warn(
        { marketId: snapshot.marketId, was: compareBase.sequence, now: next.sequence },
        'ws: upstream sequence went backwards',
      );
      this.#clearCoalesce(snapshot.marketId);
      this.#books.set(snapshot.marketId, next);
      this.#fanOut(next, null, true);
      return null;
    }

    if (next.sequence === compareBase.sequence) {
      if (!sidesEqual(compareBase.bids, next.bids) || !sidesEqual(compareBase.asks, next.asks)) {
        this.#log.warn(
          { marketId: snapshot.marketId, sequence: next.sequence },
          'ws: same-sequence level change — forcing snapshot repair',
        );
        this.#clearCoalesce(snapshot.marketId);
        this.#books.set(snapshot.marketId, next);
        this.#fanOut(next, null, true);
      } else if (!window?.pending) {
        this.#fanOut(emitted, null);
      }
      return null;
    }

    const coalesceMs = this.#options.coalesceMs;
    if (Number.isFinite(coalesceMs) && coalesceMs > 0 && window) {
      window.pending = next;
      return null;
    }

    const delta = diffDepth(emitted, next);
    this.#books.set(snapshot.marketId, next);
    this.#fanOut(next, delta);
    this.#armCoalesce(snapshot.marketId);
    return delta;
  }

  #fanOut(book: DepthBook, delta: DepthDelta | null, forceRepair = false): void {
    if (this.isEngineUnavailable(book.marketId)) return;
    this.#remember(book.marketId, delta, forceRepair);
    let snapshotFrame: string | null = null;
    const snapshot = (): string => (snapshotFrame ??= JSON.stringify(toSnapshot(book)));
    const deltaFrame = delta === null ? null : JSON.stringify(delta);

    for (const sub of [...this.#subscriptions]) {
      if (sub.closed || sub.marketId !== book.marketId) continue;

      if (sub.pending !== null) {
        if (delta !== null) this.#queue(sub, delta);
        if (bookHasRestingDepth(book)) this.#flush(sub);
        continue;
      }

      if (isPublishedHighWaterBytes(this.#options.highWaterBytes) && sub.sink.bufferedBytes > this.#options.highWaterBytes) {
        sub.lagging = true;
        sub.lagTicks += 1;
        if (delta !== null) this.#droppedFrames += 1;
        if (isPublishedMaxLagTicks(this.#options.maxLagTicks) && sub.lagTicks >= this.#options.maxLagTicks) {
          this.#evictions += 1;
          this.#evict(
            sub,
            CLOSE_TRY_LATER,
            `slow consumer: outbound buffer over ${this.#options.highWaterBytes} bytes for ${sub.lagTicks} ticks`,
          );
        }
        continue;
      }

      sub.lagTicks = 0;

      if (sub.lagging || forceRepair) {
        sub.lagging = false;
        this.#repairs += 1;
        this.#write(sub, snapshot());
        continue;
      }

      if (deltaFrame !== null) this.#write(sub, deltaFrame);
    }
  }

  #remember(marketId: string, delta: DepthDelta | null, forceRepair: boolean): void {
    if (forceRepair) {
      this.#recent.delete(marketId);
      return;
    }
    if (delta === null) return;
    const recent = this.#recent.get(marketId) ?? [];
    const last = recent.at(-1);
    const kept = last && last.sequence !== delta.fromSequence ? [] : recent;
    kept.push(delta);
    if (kept.length > this.#options.maxPendingDeltas) kept.splice(0, kept.length - this.#options.maxPendingDeltas);
    this.#recent.set(marketId, kept);
  }

  #resumeFrom(book: DepthBook, since: number): DepthDelta[] | null {
    if (since === book.sequence) return [];
    if (since > book.sequence) return null;
    const recent = this.#recent.get(book.marketId) ?? [];
    const start = recent.findIndex((delta) => delta.fromSequence === since);
    if (start < 0) return null;
    const missed = recent.slice(start);
    let cursor = since;
    for (const delta of missed) {
      if (delta.fromSequence !== cursor) return null;
      cursor = delta.sequence;
    }
    return cursor === book.sequence ? missed : null;
  }

  #queue(sub: Subscription, delta: DepthDelta): void {
    const pending = sub.pending;
    if (pending === null) return;
    pending.push(delta);
    if (pending.length <= this.#options.maxPendingDeltas) return;

    sub.pending = [];
    this.#log.warn({ marketId: sub.marketId }, 'ws: pending delta buffer overflowed during connect — snapshot still carries them');
  }

  #flush(sub: Subscription): void {
    if (sub.closed || sub.pending === null) return;
    if (this.isEngineUnavailable(sub.marketId)) return;
    const book = this.#books.get(sub.marketId);
    if (!book || !bookHasRestingDepth(book)) {
      return;
    }

    const buffered = (sub.pending ?? []).slice().sort((a, b) => a.sequence - b.sequence);
    sub.pending = null;

    const missed = sub.since === null ? null : this.#resumeFrom(book, sub.since);
    if (missed === null) {
      this.#write(sub, JSON.stringify(toSnapshot(book)));
    } else {
      this.#resumes += 1;
      for (const delta of missed) this.#write(sub, JSON.stringify(delta));
    }

    let cursor = book.sequence;
    for (const delta of buffered) {
      if (delta.sequence <= cursor) continue;
      if (delta.fromSequence !== cursor) break;
      this.#write(sub, JSON.stringify(delta));
      cursor = delta.sequence;
    }
  }

  #write(sub: Subscription, frame: string): void {
    try {
      sub.sink.send(frame);
    } catch (err) {
      this.#evict(sub, CLOSE_GOING_AWAY, err instanceof Error ? err.message : 'send failed');
    }
  }

  #evict(sub: Subscription, code: number, reason: string): void {
    if (sub.closed) return;
    sub.closed = true;
    const removed = this.#subscriptions.delete(sub);
    try {
      sub.sink.close(code, reason);
    } catch {}
    this.#forgetIdleBook(sub.marketId);
    if (removed) {
      this.#noteWatched();
      this.#notifyConnections();
    }
  }

  closeAll(code: number, reason: string): void {
    for (const sub of [...this.#subscriptions]) this.#evict(sub, code, reason);
    for (const window of this.#coalesce.values()) clearTimeout(window.timer);
    this.#coalesce.clear();
    this.#books.clear();
  }

  bookFor(marketId: string): DepthBook | undefined {
    return this.#books.get(marketId);
  }

  repairLagging(marketId: string): void {
    const book = this.#books.get(marketId);
    if (!book) return;
    const highWater = this.#options.highWaterBytes;
    const checkWater = isPublishedHighWaterBytes(highWater);
    let needsPass = false;
    for (const sub of this.#subscriptions) {
      if (sub.closed || sub.marketId !== marketId) continue;
      if (sub.lagging || sub.pending !== null || (checkWater && sub.sink.bufferedBytes > highWater)) {
        needsPass = true;
        break;
      }
    }
    if (needsPass) this.#fanOut(book, null);
  }

  resync(sink: DepthSink): 'sent' | 'pending' | 'deferred' | 'absent' | 'not_subscribed' {
    let sub: Subscription | undefined;
    for (const candidate of this.#subscriptions) {
      if (!candidate.closed && candidate.sink === sink) {
        sub = candidate;
        break;
      }
    }
    if (!sub) return 'not_subscribed';
    if (sub.pending !== null) return 'pending';
    if (this.isEngineUnavailable(sub.marketId)) {
      this.#write(sub, depthEngineUnavailableFrame(sub.marketId));
      return 'sent';
    }
    const book = this.#books.get(sub.marketId);
    if (!book || !bookHasRestingDepth(book)) return 'absent';
    if (isPublishedHighWaterBytes(this.#options.highWaterBytes) && sub.sink.bufferedBytes > this.#options.highWaterBytes) {
      sub.lagging = true;
      return 'deferred';
    }
    sub.lagging = false;
    sub.lagTicks = 0;
    this.#repairs += 1;
    this.#write(sub, JSON.stringify(toSnapshot(book)));
    return 'sent';
  }

  noteReachable(marketId: string): void {
    this.#unavailable.delete(marketId);
  }

  markEngineUnavailable(marketId: string): void {
    this.#clearCoalesce(marketId);
    const first = !this.#unavailable.has(marketId);
    this.#unavailable.add(marketId);
    if (!first) return;
    const frame = depthEngineUnavailableFrame(marketId);
    for (const sub of [...this.#subscriptions]) {
      if (sub.closed || sub.marketId !== marketId) continue;
      this.#write(sub, frame);
    }
  }
}
