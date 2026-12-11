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
import {
  confirmsTradingResume,
  DEPTH_VENUE_HALTED,
  depthMatchingTradingFrame,
  type MatchingTradingResumeEvidence,
  type DepthMatchingTradingCode,
} from '../matching-trading.js';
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
  readonly clock?: () => number;
  readonly onMatchingAvailabilityChange?: (available: boolean) => void;
  readonly onMatchingTradingChange?: (
    marketId: string,
    code: DepthMatchingTradingCode | null,
    confirmedOpen?: MatchingTradingResumeEvidence,
  ) => void;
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

const NO_LOG: HubLogger = { info: () => undefined, warn: () => undefined };

export class DepthHub {
  readonly #source: DepthSource;
  readonly #registry: MarketRegistry;
  readonly #options: Required<
    Omit<DepthHubOptions, 'registry' | 'muxMaxConnections' | 'onMatchingAvailabilityChange' | 'onMatchingTradingChange'>
  >;
  readonly #onMatchingAvailabilityChange?: (available: boolean) => void;
  readonly #onMatchingTradingChange?: (
    marketId: string,
    code: DepthMatchingTradingCode | null,
    confirmedOpen?: MatchingTradingResumeEvidence,
  ) => void;
  readonly #log: HubLogger;
  readonly #muxMax: number | undefined;

  readonly #subscriptions = new Set<Subscription>();
  readonly #books = new Map<string, DepthBook>();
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
  readonly #trading = new Map<string, DepthMatchingTradingCode>();

  constructor(source: DepthSource, options: DepthHubOptions, log: HubLogger = NO_LOG) {
    const { registry, onMatchingAvailabilityChange, onMatchingTradingChange, muxMaxConnections, ...rest } = options;
    this.#muxMax = muxMaxConnections;
    this.#source = source;
    this.#registry = registry ?? source;
    this.#options = { maxPendingDeltas: 512, clock: Date.now, ...rest };
    this.#onMatchingAvailabilityChange = onMatchingAvailabilityChange;
    this.#onMatchingTradingChange = onMatchingTradingChange;
    this.#log = log;
  }

  get connections(): number {
    return this.#subscriptions.size;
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
    for (const sub of this.#subscriptions) if (!sub.closed) active.add(sub.marketId);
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

  matchingTrading(marketId: string): DepthMatchingTradingCode | null {
    return this.#trading.get(marketId) ?? null;
  }

  isMatchingNotTradable(marketId: string): boolean {
    return this.#trading.has(marketId);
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

  /**
   * Register a sink for a market. Returns its own detach.
   *
   * Synchronous on purpose: the caller is a socket `connection` handler and must
   * not have to await anything before it can wire up `close`. The snapshot is
   * produced on a later turn, and the buffering above is what makes that safe.
   */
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

    const sub: Subscription = { marketId, sink, mux, pending: [], since, lagTicks: 0, lagging: false, closed: false };
    this.#subscriptions.add(sub);
    void this.#open(sub);

    return () => {
      sub.closed = true;
      this.#subscriptions.delete(sub);
      this.#forgetIdleBook(marketId);
    };
  }

  async #open(sub: Subscription): Promise<void> {
    try {
      if (!(await this.ensureKnownMarket(sub.marketId))) {
        this.#evict(sub, CLOSE_POLICY, resolveWsCopy(WS_COPY.unknownMarket));
        return;
      }
      if (sub.closed) return;

      if (!this.#books.has(sub.marketId)) await this.#seed(sub.marketId);
      if (sub.closed) {
        this.#forgetIdleBook(sub.marketId);
        return;
      }

      if (!this.#books.has(sub.marketId)) {
        if (this.isEngineUnavailable(sub.marketId)) {
          this.#write(sub, depthEngineUnavailableFrame(sub.marketId));
        } else if (this.isMatchingNotTradable(sub.marketId)) {
          this.#write(sub, depthMatchingTradingFrame(sub.marketId, this.#trading.get(sub.marketId)!));
        }
        return;
      }

      if (this.isEngineUnavailable(sub.marketId)) {
        this.#write(sub, depthEngineUnavailableFrame(sub.marketId));
        return;
      }

      if (this.isMatchingNotTradable(sub.marketId)) {
        this.#write(sub, depthMatchingTradingFrame(sub.marketId, this.#trading.get(sub.marketId)!));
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
    if (this.#missRefreshAt !== 0 && now - this.#missRefreshAt < this.#options.marketsRefreshMs) {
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
        const existing = this.#books.get(marketId);
        if (existing !== undefined && existing.sequence > snapshot.sequence) {
          this.#log.warn(
            { marketId, seedSequence: snapshot.sequence, bookSequence: existing.sequence },
            'ws: seed snapshot older than current book — skipped',
          );
          return;
        }
        const trading = this.#source.trading?.(marketId) ?? null;
        this.#setTrading(marketId, trading, this.#source.tradingOpenEvidence?.(marketId) ?? false);
        this.ingest(snapshot);
      } catch (err) {
        if (!(err instanceof DepthNoBookError)) this.#noteEngineDown(marketId);
        this.#log.warn(
          { marketId, err: err instanceof Error ? err.message : String(err) },
          err instanceof DepthNoBookError
            ? 'ws: depth seed — matching holds no book (absence, not engine-down)'
            : 'ws: depth seed failed — disclosing depth.engine_unavailable; poll will replace when matching recovers',
        );
      } finally {
        this.#seeding.delete(marketId);
      }
    })();
    this.#seeding.set(marketId, run);
    return run;
  }

  #forgetIdleBook(marketId: string): void {
    if (this.#hasLiveSubscriber(marketId)) return;
    this.#books.delete(marketId);
    this.#recent.delete(marketId);
  }

  #hasLiveSubscriber(marketId: string): boolean {
    for (const sub of this.#subscriptions) if (!sub.closed && sub.marketId === marketId) return true;
    return false;
  }

  ingest(snapshot: DepthSnapshot): DepthDelta | null {
    this.#noteEngineUp(snapshot.marketId);
    if (!this.#hasLiveSubscriber(snapshot.marketId)) return null;
    const previous = this.#books.get(snapshot.marketId);
    const next = bookFromSnapshot(snapshot);
    if (bookIsCrossed(next)) {
      this.#log.warn({ marketId: snapshot.marketId, sequence: snapshot.sequence }, 'ws: crossed book withheld — not offered as live');
      return null;
    }
    if (this.isMatchingNotTradable(snapshot.marketId)) {
      if (bookHasRestingDepth(next) || previous) this.#books.set(snapshot.marketId, next);
      return null;
    }
    if (!previous && !bookHasRestingDepth(next)) {
      return null;
    }
    this.#books.set(snapshot.marketId, next);

    if (!previous) {
      this.#fanOut(next, null);
      return null;
    }

    if (next.sequence < previous.sequence) {
      this.#log.warn({ marketId: snapshot.marketId, was: previous.sequence, now: next.sequence }, 'ws: upstream sequence went backwards');
      this.#fanOut(next, null, true);
      return null;
    }

    if (next.sequence === previous.sequence) {
      if (!sidesEqual(previous.bids, next.bids) || !sidesEqual(previous.asks, next.asks)) {
        this.#log.warn(
          { marketId: snapshot.marketId, sequence: next.sequence },
          'ws: same-sequence level change — forcing snapshot repair',
        );
        this.#fanOut(next, null, true);
      } else {
        this.#fanOut(next, null);
      }
      return null;
    }

    const delta = diffDepth(previous, next);
    this.#fanOut(next, delta);
    return delta;
  }

  #fanOut(book: DepthBook, delta: DepthDelta | null, forceRepair = false): void {
    if (this.isEngineUnavailable(book.marketId)) return;
    if (this.isMatchingNotTradable(book.marketId)) return;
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
    if (this.isMatchingNotTradable(sub.marketId)) return;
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
    this.#subscriptions.delete(sub);
    try {
      sub.sink.close(code, reason);
    } catch {
    }
    this.#forgetIdleBook(sub.marketId);
  }

  closeAll(code: number, reason: string): void {
    for (const sub of [...this.#subscriptions]) this.#evict(sub, code, reason);
    this.#books.clear();
  }

  bookFor(marketId: string): DepthBook | undefined {
    return this.#books.get(marketId);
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
    const trading = this.#trading.get(sub.marketId);
    if (trading !== undefined) {
      this.#write(sub, depthMatchingTradingFrame(sub.marketId, trading));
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

  noteMatchingReachable(marketId: string): void {
    this.#noteEngineUp(marketId);
  }

  markEngineUnavailable(marketId: string): void {
    const first = !this.#unavailable.has(marketId);
    this.#noteEngineDown(marketId);
    if (!first) return;
    const frame = depthEngineUnavailableFrame(marketId);
    for (const sub of [...this.#subscriptions]) {
      if (sub.closed || sub.marketId !== marketId) continue;
      this.#write(sub, frame);
    }
  }

  noteMatchingTrading(marketId: string, code: DepthMatchingTradingCode | null, confirmedOpen: MatchingTradingResumeEvidence = false): void {
    const changed = this.#setTrading(marketId, code, confirmedOpen);
    if (!changed) return;
    if (code === null) {
      const book = this.#books.get(marketId);
      if (book && bookHasRestingDepth(book)) this.#fanOut(book, null, true);
      return;
    }
    const frame = depthMatchingTradingFrame(marketId, code);
    for (const sub of [...this.#subscriptions]) {
      if (sub.closed || sub.marketId !== marketId) continue;
      this.#write(sub, frame);
    }
  }

  #setTrading(marketId: string, code: DepthMatchingTradingCode | null, confirmedOpen: MatchingTradingResumeEvidence = false): boolean {
    const prev = this.#trading.get(marketId) ?? null;
    if (code === null && !confirmsTradingResume(confirmedOpen, prev === DEPTH_VENUE_HALTED)) return false;
    if (code === null) {
      if (prev === null) return false;
      this.#trading.delete(marketId);
      this.#onMatchingTradingChange?.(marketId, null, true);
      return true;
    }
    if (prev === code) return false;
    this.#trading.set(marketId, code);
    this.#onMatchingTradingChange?.(marketId, code);
    return true;
  }

  #noteEngineDown(marketId: string): void {
    const wasAvailable = this.#unavailable.size === 0;
    this.#unavailable.add(marketId);
    if (wasAvailable) this.#onMatchingAvailabilityChange?.(false);
  }

  #noteEngineUp(marketId: string): void {
    const wasAvailable = this.#unavailable.size === 0;
    this.#unavailable.delete(marketId);
    if (!wasAvailable && this.#unavailable.size === 0) this.#onMatchingAvailabilityChange?.(true);
  }
}
