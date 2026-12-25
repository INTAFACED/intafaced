import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_POLICY, CLOSE_TRY_LATER, type DepthSink, type HubLogger } from '../depth/hub.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { isPublishedMaxLagTicks } from '../max-lag-ticks.js';

export const TICKER_UNAVAILABLE = 'ticker.unavailable' as const;

export interface TickerRow {
  readonly market: string;
  readonly symbol: string;
  readonly last: string | null;
  readonly change24h: string | null;
  readonly changePct24h: string | null;
  readonly high: string | null;
  readonly low: string | null;
  readonly volume: string | null;
  readonly quoteVolume: string | null;
  readonly bid: string | null;
  readonly ask: string | null;
  readonly spread: string | null;
}

export interface TickerHubOptions {
  readonly highWaterBytes: number | undefined;
  readonly maxLagTicks: number | undefined;
  readonly maxConnections: number | undefined;
  readonly throttleMs: number;
  readonly onDemand?: () => void;
}

interface Subscription {
  readonly sink: DepthSink;
  readonly market: string | null;
  lagTicks: number;
  lagging: boolean;
  closed: boolean;
  primed: boolean;
}

const NO_LOG: HubLogger = { info: () => undefined, warn: () => undefined };

function sameRow(a: TickerRow | undefined, b: TickerRow): boolean {
  return (
    a !== undefined &&
    a.symbol === b.symbol &&
    a.last === b.last &&
    a.change24h === b.change24h &&
    a.changePct24h === b.changePct24h &&
    a.high === b.high &&
    a.low === b.low &&
    a.volume === b.volume &&
    a.quoteVolume === b.quoteVolume &&
    a.bid === b.bid &&
    a.ask === b.ask &&
    a.spread === b.spread
  );
}

export class TickerHub {
  readonly #options: TickerHubOptions;
  readonly #log: HubLogger;
  readonly #subscriptions = new Set<Subscription>();
  readonly #connectionListeners = new Set<(count: number) => void>();
  readonly #cache = new Map<string, TickerRow>();
  #allTickersJson: string | null = null;
  #allSnapshotFrame: { readonly ts: number; readonly frame: string } | null = null;
  readonly #marketTickersJson = new Map<string, string>();
  readonly #marketSnapshotFrame = new Map<string, { readonly ts: number; readonly frame: string }>();
  readonly #sent = new Map<string, { row: TickerRow; at: number }>();
  readonly #dirty = new Set<string>();
  #unavailable = false;
  #droppedFrames = 0;
  #evictions = 0;
  #repairs = 0;
  #frames = 0;

  constructor(options: TickerHubOptions, log: HubLogger = NO_LOG) {
    this.#options = options;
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

  #notifyConnections(): void {
    const count = this.#subscriptions.size;
    for (const listener of this.#connectionListeners) listener(count);
  }

  get maxConnections(): number | undefined {
    return this.#options.maxConnections;
  }

  get throttleMs(): number {
    return this.#options.throttleMs;
  }

  get available(): boolean {
    return !this.#unavailable;
  }

  get stats(): { connections: number; markets: number; frames: number; droppedFrames: number; evictions: number; repairs: number } {
    return {
      connections: this.#subscriptions.size,
      markets: this.#cache.size,
      frames: this.#frames,
      droppedFrames: this.#droppedFrames,
      evictions: this.#evictions,
      repairs: this.#repairs,
    };
  }

  rowFor(market: string): TickerRow | undefined {
    return this.#cache.get(market);
  }

  attach(market: string | null, sink: DepthSink, now: number = Date.now()): (() => void) | null {
    if (!isPublishedHighWaterBytes(this.#options.highWaterBytes)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.highWaterBytesUnset));
      return null;
    }
    if (!isPublishedMaxLagTicks(this.#options.maxLagTicks)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.maxLagTicksUnset));
      return null;
    }
    const max = this.#options.maxConnections;
    if (!isPublishedConnectionCeiling(max)) {
      sink.close(CLOSE_POLICY, resolveWsCopy(WS_COPY.muxMaxSeatsUnset));
      return null;
    }
    if (this.#subscriptions.size >= max) {
      sink.close(CLOSE_TRY_LATER, resolveWsCopy(WS_COPY.atCapacity));
      return null;
    }

    const sub: Subscription = { sink, market, lagTicks: 0, lagging: false, closed: false, primed: false };
    this.#subscriptions.add(sub);
    this.#notifyConnections();

    if (this.#unavailable) this.#write(sub, TICKER_STATUS_FRAME);
    else if (this.#cache.size > 0) this.#sendSnapshot(sub, now);
    else this.#options.onDemand?.();

    return () => {
      sub.closed = true;
      const removed = this.#subscriptions.delete(sub);
      if (this.#subscriptions.size === 0) this.#forgetAll();
      if (removed) this.#notifyConnections();
    };
  }

  resync(sink: DepthSink, now: number = Date.now()): 'sent' | 'deferred' | 'absent' | 'not_subscribed' {
    let sub: Subscription | undefined;
    for (const s of this.#subscriptions) {
      if (s.sink === sink && !s.closed) {
        sub = s;
        break;
      }
    }
    if (!sub) return 'not_subscribed';
    if (this.#unavailable) {
      this.#write(sub, TICKER_STATUS_FRAME);
      return 'sent';
    }
    if (this.#overHighWater(sub)) {
      sub.lagging = true;
      return 'deferred';
    }
    if (!this.#sendSnapshot(sub, now)) return 'absent';
    this.#repairs += 1;
    return 'sent';
  }

  ingest(rows: readonly TickerRow[], now: number): void {
    if (this.#subscriptions.size === 0) return;
    const wasUnavailable = this.#unavailable;
    this.#unavailable = false;

    const present = new Set<string>();
    let cacheChanged = false;
    for (const row of rows) {
      present.add(row.market);
      const prev = this.#cache.get(row.market);
      if (!sameRow(prev, row)) {
        cacheChanged = true;
        this.#marketTickersJson.delete(row.market);
        this.#marketSnapshotFrame.delete(row.market);
      }
      this.#cache.set(row.market, row);
      if (sameRow(this.#sent.get(row.market)?.row, row)) this.#dirty.delete(row.market);
      else this.#dirty.add(row.market);
    }
    for (const market of [...this.#cache.keys()]) {
      if (present.has(market)) continue;
      cacheChanged = true;
      this.#cache.delete(market);
      this.#marketTickersJson.delete(market);
      this.#marketSnapshotFrame.delete(market);
      this.#sent.delete(market);
      this.#dirty.delete(market);
    }
    if (cacheChanged) {
      this.#allTickersJson = null;
      this.#allSnapshotFrame = null;
    }

    const primedNow = new Set<Subscription>();
    if (!wasUnavailable)
      for (const sub of this.#subscriptions)
        if (!sub.closed && !sub.primed && !this.#overHighWater(sub) && this.#sendSnapshot(sub, now)) primedNow.add(sub);

    if (wasUnavailable) {
      for (const sub of [...this.#subscriptions]) if (!sub.closed) this.#sendSnapshot(sub, now);
      for (const market of this.#dirty) this.#markSent(market, now);
      this.#dirty.clear();
      return;
    }
    this.flush(now, primedNow);
  }

  flush(now: number, snapshotted: ReadonlySet<Subscription> = new Set()): void {
    if (this.#subscriptions.size === 0) return;
    const repaired = new Set<Subscription>(snapshotted);
    const overNow = new Set<Subscription>();

    for (const sub of [...this.#subscriptions]) {
      if (sub.closed) continue;
      if (this.#overHighWater(sub)) {
        sub.lagging = true;
        sub.lagTicks += 1;
        overNow.add(sub);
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
      if (sub.lagging && !this.#unavailable) {
        sub.lagging = false;
        this.#repairs += 1;
        this.#sendSnapshot(sub, now);
        repaired.add(sub);
      }
    }

    if (this.#unavailable || this.#dirty.size === 0) return;
    const eligible: TickerRow[] = [];
    for (const market of this.#dirty) {
      const sent = this.#sent.get(market);
      if (sent !== undefined && now - sent.at < this.#options.throttleMs) continue;
      const row = this.#cache.get(market);
      if (row) eligible.push(row);
    }
    if (eligible.length === 0) return;
    for (const row of eligible) {
      this.#markSent(row.market, now);
      this.#dirty.delete(row.market);
    }

    let allFrame: string | null = null;
    let byMarket: Map<string, string> | null = null;
    for (const sub of [...this.#subscriptions]) {
      if (sub.closed || repaired.has(sub)) continue;
      if (overNow.has(sub)) {
        this.#droppedFrames += 1;
        continue;
      }
      if (sub.market === null) {
        allFrame ??= rowsFrame('update', now, eligible);
        this.#write(sub, allFrame);
      } else {
        let frame = byMarket?.get(sub.market);
        if (frame === undefined) {
          const mine = eligible.filter((row) => row.market === sub.market);
          if (mine.length === 0) continue;
          frame = rowsFrame('update', now, mine);
          byMarket ??= new Map();
          byMarket.set(sub.market, frame);
        }
        this.#write(sub, frame);
      }
    }
  }

  markUnavailable(): void {
    if (this.#unavailable) return;
    this.#unavailable = true;
    this.#dirty.clear();
    this.#sent.clear();
    this.#cache.clear();
    this.#clearSnapshotCache();
    for (const sub of [...this.#subscriptions]) if (!sub.closed) this.#write(sub, TICKER_STATUS_FRAME);
  }

  closeAll(code: number, reason: string): void {
    for (const sub of [...this.#subscriptions]) this.#evict(sub, code, reason);
    this.#forgetAll();
  }

  #clearSnapshotCache(): void {
    this.#allTickersJson = null;
    this.#allSnapshotFrame = null;
    this.#marketTickersJson.clear();
    this.#marketSnapshotFrame.clear();
  }

  #markSent(market: string, now: number): void {
    const row = this.#cache.get(market);
    if (row) this.#sent.set(market, { row, at: now });
  }

  #overHighWater(sub: Subscription): boolean {
    const limit = this.#options.highWaterBytes;
    return isPublishedHighWaterBytes(limit) && sub.sink.bufferedBytes > limit;
  }

  #snapshotFrame(market: string | null, now: number): string | null {
    if (market === null) {
      if (this.#cache.size === 0) return null;
      if (this.#allSnapshotFrame !== null && this.#allSnapshotFrame.ts === now) {
        return this.#allSnapshotFrame.frame;
      }
      const tickersJson = (this.#allTickersJson ??= JSON.stringify([...this.#cache.values()]));
      const frame = `{"type":"snapshot","ts":${JSON.stringify(now)},"tickers":${tickersJson}}`;
      this.#allSnapshotFrame = { ts: now, frame };
      return frame;
    }
    const row = this.#cache.get(market);
    if (!row) return null;
    const cached = this.#marketSnapshotFrame.get(market);
    if (cached !== undefined && cached.ts === now) return cached.frame;
    let tickersJson = this.#marketTickersJson.get(market);
    if (tickersJson === undefined) {
      tickersJson = JSON.stringify([row]);
      this.#marketTickersJson.set(market, tickersJson);
    }
    const frame = `{"type":"snapshot","ts":${JSON.stringify(now)},"tickers":${tickersJson}}`;
    this.#marketSnapshotFrame.set(market, { ts: now, frame });
    return frame;
  }

  #sendSnapshot(sub: Subscription, now: number): boolean {
    const frame = this.#snapshotFrame(sub.market, now);
    if (frame === null) return false;
    this.#write(sub, frame);
    sub.primed = true;
    return true;
  }

  #write(sub: Subscription, frame: string): void {
    try {
      sub.sink.send(frame);
      this.#frames += 1;
    } catch (err) {
      this.#evict(sub, 1001, err instanceof Error ? err.message : 'send failed');
    }
  }

  #evict(sub: Subscription, code: number, reason: string): void {
    if (sub.closed) return;
    sub.closed = true;
    const removed = this.#subscriptions.delete(sub);
    try {
      sub.sink.close(code, reason);
    } catch {}
    if (this.#subscriptions.size === 0) this.#forgetAll();
    if (removed) this.#notifyConnections();
  }

  #forgetAll(): void {
    this.#cache.clear();
    this.#clearSnapshotCache();
    this.#sent.clear();
    this.#dirty.clear();
    this.#unavailable = false;
    this.#log.info({}, 'ws: ticker cache dropped — no subscribers');
  }
}

function rowsFrame(type: 'snapshot' | 'update', now: number, rows: readonly TickerRow[]): string {
  return JSON.stringify({ type, ts: now, tickers: rows });
}

const TICKER_STATUS_FRAME = JSON.stringify({ type: 'status', code: TICKER_UNAVAILABLE });
