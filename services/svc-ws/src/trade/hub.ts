import { tradePrintFromFill, type FillLike, type TradePrint } from '@intafaced/market-data';
import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_GOING_AWAY, CLOSE_POLICY, CLOSE_TRY_LATER, type DepthSink, type HubLogger } from '../depth/hub.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { isPublishedMaxLagTicks } from '../max-lag-ticks.js';
import { isPublishedTradeRecentLimit } from '../trade-recent-limit.js';

function takerSideOf(fill: { readonly takerSide?: unknown }): 'buy' | 'sell' | undefined {
  return fill.takerSide === 'buy' || fill.takerSide === 'sell' ? fill.takerSide : undefined;
}

export type StoredPrint = TradePrint & { readonly side?: 'buy' | 'sell'; readonly tradeId?: string };

export type VenueTradesStatus = 'trades.live' | 'trades.unavailable';

export type TradeSink = DepthSink;

export interface TradeHubOptions {
  readonly highWaterBytes: number | undefined;
  readonly maxLagTicks: number | undefined;
  readonly maxConnections: number | undefined;
  readonly muxMaxConnections?: number | undefined;
  readonly recentLimit: number | undefined;
  readonly ensureKnownMarket: (marketId: string) => Promise<boolean>;
  readonly seedRecent?: (marketId: string) => Promise<readonly TradePrint[]>;
  readonly onWatched?: (markets: readonly string[]) => void;
}

function isLiveZeroTapePayload(value: unknown): boolean {
  if (Array.isArray(value) && value.length === 0) return true;
  if (value !== null && typeof value === 'object' && 'trades' in value) {
    const trades = (value as { trades: unknown }).trades;
    return Array.isArray(trades) && trades.length === 0;
  }
  return false;
}

interface Subscription {
  readonly marketId: string;
  readonly sink: TradeSink;
  readonly mux: boolean;
  readonly attachedAt: number;
  pending: boolean;
  lagTicks: number;
  closed: boolean;
}

const statusFrame = (marketId: string, code: VenueTradesStatus) => JSON.stringify({ type: 'status', code, marketId });

const NO_LOG: HubLogger = { info: () => undefined, warn: () => undefined };

export class TradeHub {
  readonly #options: TradeHubOptions;
  readonly #log: HubLogger;

  readonly #subscriptions = new Set<Subscription>();
  readonly #byMarket = new Map<string, Set<Subscription>>();
  #muxSeats = 0;
  #directSeats = 0;
  #fanOutId = 0;
  readonly #recent = new Map<string, StoredPrint[]>();
  readonly #recentFrames = new Map<string, (string | null)[]>();
  readonly #seen = new Map<string, Set<number>>();
  readonly #seeding = new Map<string, Promise<void>>();
  readonly #status = new Map<string, { readonly code: VenueTradesStatus; readonly frame: string }>();
  #watched = '';

  #droppedFrames = 0;
  #evictions = 0;
  #prints = 0;

  constructor(options: TradeHubOptions, log: HubLogger = NO_LOG) {
    this.#options = options;
    this.#log = log;
  }

  get connections(): number {
    return this.#subscriptions.size;
  }

  get muxConnections(): number {
    return this.#seats(true);
  }

  get muxMaxConnections(): number | undefined {
    return this.#options.muxMaxConnections;
  }

  #addSubscription(sub: Subscription): void {
    this.#subscriptions.add(sub);
    let bucket = this.#byMarket.get(sub.marketId);
    if (!bucket) {
      bucket = new Set();
      this.#byMarket.set(sub.marketId, bucket);
    }
    bucket.add(sub);
    if (sub.mux) this.#muxSeats += 1;
    else this.#directSeats += 1;
  }

  #removeSubscription(sub: Subscription): boolean {
    const removed = this.#subscriptions.delete(sub);
    if (!removed) return false;
    const bucket = this.#byMarket.get(sub.marketId);
    if (bucket) {
      bucket.delete(sub);
      if (bucket.size === 0) this.#byMarket.delete(sub.marketId);
    }
    if (sub.mux) this.#muxSeats -= 1;
    else this.#directSeats -= 1;
    return true;
  }

  #seats(mux: boolean): number {
    return mux ? this.#muxSeats : this.#directSeats;
  }

  get maxConnections(): number | undefined {
    return this.#options.maxConnections;
  }

  get recentLimit(): number | undefined {
    return this.#options.recentLimit;
  }

  get stats(): { connections: number; markets: number; prints: number; droppedFrames: number; evictions: number } {
    return {
      connections: this.#subscriptions.size,
      markets: this.#recent.size,
      prints: this.#prints,
      droppedFrames: this.#droppedFrames,
      evictions: this.#evictions,
    };
  }

  recentFor(marketId: string): readonly StoredPrint[] {
    return this.#recent.get(marketId) ?? [];
  }

  attach(marketId: string, sink: TradeSink, options: { readonly mux?: boolean } = {}): (() => void) | null {
    const mux = options.mux === true;
    if (!isPublishedTradeRecentLimit(this.#options.recentLimit)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.tradeRecentLimitUnset));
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
    const max = mux ? this.#options.muxMaxConnections : this.#options.maxConnections;
    if (!isPublishedConnectionCeiling(max)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(mux ? WS_COPY.muxMaxSeatsUnset : WS_COPY.maxConnectionsUnset));
      return null;
    }
    if (this.#seats(mux) >= max) {
      sink.close(CLOSE_TRY_LATER, resolveWsCopy(WS_COPY.atCapacity));
      return null;
    }

    const sub: Subscription = { marketId, sink, mux, attachedAt: this.#fanOutId, pending: true, lagTicks: 0, closed: false };
    this.#addSubscription(sub);
    this.#noteWatched();
    void this.#open(sub);

    return () => {
      sub.closed = true;
      this.#removeSubscription(sub);
      this.#forgetIdleMarket(marketId);
    };
  }

  #noteWatched(): void {
    if (!this.#options.onWatched) return;
    const markets: string[] = [];
    for (const [marketId, subs] of this.#byMarket) {
      for (const s of subs) {
        if (!s.closed) {
          markets.push(marketId);
          break;
        }
      }
    }
    markets.sort();
    const key = markets.join('\n');
    if (key === this.#watched) return;
    this.#watched = key;
    this.#options.onWatched(markets);
  }

  ingestVenue(print: StoredPrint): StoredPrint | null {
    return this.#acceptPrint(print);
  }

  status(marketId: string, code: VenueTradesStatus): void {
    if (!this.#hasWatcher(marketId) || this.#status.get(marketId)?.code === code) return;
    const frame = statusFrame(marketId, code);
    this.#status.set(marketId, { code, frame });
    const subs = this.#byMarket.get(marketId);
    if (!subs) return;
    const tick = ++this.#fanOutId;
    for (const sub of subs) {
      if (!sub.closed && !sub.pending && sub.attachedAt < tick) this.#write(sub, frame);
    }
  }

  #forgetIdleMarket(marketId: string): void {
    if (this.#hasWatcher(marketId)) return;
    this.#recent.delete(marketId);
    this.#recentFrames.delete(marketId);
    this.#seen.delete(marketId);
    this.#status.delete(marketId);
    this.#noteWatched();
  }

  async #open(sub: Subscription): Promise<void> {
    try {
      if (!(await this.#options.ensureKnownMarket(sub.marketId))) {
        this.#evict(sub, CLOSE_POLICY, resolveWsCopy(WS_COPY.unknownMarket));
        return;
      }
      if (sub.closed) return;
      if (this.#options.seedRecent && !this.#recent.has(sub.marketId)) {
        await this.#seed(sub.marketId);
      }
      if (sub.closed) {
        this.#forgetIdleMarket(sub.marketId);
        return;
      }
      this.#flush(sub);
    } catch {
      this.#evict(sub, CLOSE_TRY_LATER, resolveWsCopy(WS_COPY.tradesUnavailable));
    }
  }

  async #seed(marketId: string): Promise<void> {
    const inFlight = this.#seeding.get(marketId);
    if (inFlight) return inFlight;
    const seedRecent = this.#options.seedRecent;
    if (!seedRecent) return;

    let finish!: () => void;
    const run = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.#seeding.set(marketId, run);

    try {
      const prints = await seedRecent(marketId);
      if (prints.length === 0) {
        this.#log.warn({ marketId }, 'ws: trade seed empty — no tape on the wire; live prints publish when they exist');
        return;
      }
      for (const print of prints) this.#acceptPrint(print);
    } catch (err) {
      this.#log.warn(
        { marketId, err: err instanceof Error ? err.message : String(err) },
        'ws: trade seed failed — no tape on the wire; matching 404 is absence not { trades: [] }',
      );
    } finally {
      this.#seeding.delete(marketId);
      finish();
    }
    return run;
  }

  #flush(sub: Subscription): void {
    if (sub.closed || !sub.pending) return;

    const frames = this.#recentFrames.get(sub.marketId);
    if (frames && frames.length > 0) {
      for (const frame of frames) {
        if (sub.closed) return;
        if (frame === null) {
          this.#log.warn({ marketId: sub.marketId }, 'ws: refused live-zero tape frame');
          continue;
        }
        this.#write(sub, frame);
      }
    }
    const status = this.#status.get(sub.marketId);
    if (status && !sub.closed) this.#write(sub, status.frame);
    sub.pending = false;
  }

  ingest(fill: FillLike & { readonly takerSide?: unknown }): TradePrint | null {
    let print: TradePrint;
    try {
      print = tradePrintFromFill(fill);
    } catch (err) {
      this.#log.warn(
        { err: err instanceof Error ? err.message : String(err), marketId: fill.marketId, sequence: fill.sequence },
        'ws: trade print rejected',
      );
      return null;
    }

    const side = takerSideOf(fill);
    const stored: StoredPrint = side === undefined ? print : { ...print, side };
    return this.#acceptPrint(stored);
  }

  #acceptPrint(print: StoredPrint): StoredPrint | null {
    const limit = this.#options.recentLimit;
    if (!isPublishedTradeRecentLimit(limit)) return null;

    if (!this.#hasWatcher(print.marketId)) {
      return null;
    }

    const seen = this.#seen.get(print.marketId) ?? new Set<number>();
    if (seen.has(print.sequence)) return null;

    if (limit === 0 && !this.#hasLiveWatcher(print.marketId)) return null;
    seen.add(print.sequence);
    this.#seen.set(print.marketId, seen);

    const frame = isLiveZeroTapePayload(print) ? null : JSON.stringify(print);

    const ring = this.#recent.get(print.marketId) ?? [];
    const frames = this.#recentFrames.get(print.marketId) ?? [];
    ring.push(print);
    frames.push(frame);
    while (ring.length > limit) {
      const dropped = ring.shift();
      frames.shift();
      if (dropped) seen.delete(dropped.sequence);
    }
    this.#recent.set(print.marketId, ring);
    this.#recentFrames.set(print.marketId, frames);

    this.#prints += 1;
    this.#fanOut(print, frame);
    return print;
  }

  #hasWatcher(marketId: string): boolean {
    const subs = this.#byMarket.get(marketId);
    if (!subs) return false;
    for (const s of subs) {
      if (!s.closed) return true;
    }
    return false;
  }

  #hasLiveWatcher(marketId: string): boolean {
    const subs = this.#byMarket.get(marketId);
    if (!subs) return false;
    for (const s of subs) {
      if (!s.closed && !s.pending) return true;
    }
    return false;
  }

  #fanOut(print: StoredPrint, frame: string | null): void {
    if (frame === null) {
      this.#log.warn({ marketId: print.marketId }, 'ws: refused live-zero tape frame');
      return;
    }
    const subs = this.#byMarket.get(print.marketId);
    if (!subs || subs.size === 0) return;

    const tick = ++this.#fanOutId;
    for (const sub of subs) {
      if (sub.closed || sub.pending || sub.attachedAt >= tick) continue;

      if (isPublishedHighWaterBytes(this.#options.highWaterBytes) && sub.sink.bufferedBytes > this.#options.highWaterBytes) {
        sub.lagTicks += 1;
        this.#droppedFrames += 1;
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
      this.#write(sub, frame);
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
    this.#removeSubscription(sub);
    try {
      sub.sink.close(code, reason);
    } catch {}
    this.#forgetIdleMarket(sub.marketId);
  }

  closeAll(code: number, reason: string): void {
    for (const sub of [...this.#subscriptions]) this.#evict(sub, code, reason);
  }
}
