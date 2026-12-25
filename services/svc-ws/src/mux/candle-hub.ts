import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_POLICY, CLOSE_TRY_LATER, type DepthSink, type HubLogger } from '../depth/hub.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { isPublishedMaxLagTicks } from '../max-lag-ticks.js';
import { MUX_INTERVAL_MS, type MuxInterval } from './protocol.js';

const CANDLES_UNAVAILABLE = 'candles.unavailable' as const;

export interface WireCandle {
  readonly t: number;
  readonly o: string;
  readonly h: string;
  readonly l: string;
  readonly c: string;
  readonly v: string;
}

interface CachedCandle extends WireCandle {
  readonly closed: boolean;
}

export interface CandleHubOptions {
  readonly highWaterBytes: number | undefined;
  readonly maxLagTicks: number | undefined;
  readonly maxConnections: number | undefined;
  readonly onDemand?: (marketId: string, interval: MuxInterval) => void;
  readonly retainMs?: number;
}

interface Subscription {
  readonly key: string;
  readonly marketId: string;
  readonly interval: MuxInterval;
  readonly sink: DepthSink;
  readonly attachedAt: number;
  lagTicks: number;
  lagging: boolean;
  closed: boolean;
}

const NO_LOG: HubLogger = { info: () => undefined, warn: () => undefined };

const KEEP = 2;

function keyOf(marketId: string, interval: MuxInterval): string {
  return `${marketId}\u0000${interval}`;
}

function isPublishedRetain(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function sameCandle(a: CachedCandle | undefined, b: CachedCandle): boolean {
  return a !== undefined && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c && a.v === b.v && a.closed === b.closed;
}

function sameCandles(a: readonly CachedCandle[] | undefined, b: readonly CachedCandle[]): boolean {
  if (a === undefined || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    const prev = a[i];
    const next = b[i];
    if (!prev || !next || prev.t !== next.t || !sameCandle(prev, next)) return false;
  }
  return true;
}

export class CandleHub {
  readonly #options: CandleHubOptions;
  readonly #log: HubLogger;
  readonly #subscriptions = new Set<Subscription>();
  readonly #byKey = new Map<string, Set<Subscription>>();
  #fanOutId = 0;
  readonly #connectionListeners = new Set<(count: number) => void>();
  readonly #cache = new Map<string, CachedCandle[]>();
  readonly #snapshotFrames = new Map<string, string[]>();
  readonly #bucket = new Map<string, number>();
  readonly #unavailable = new Set<string>();
  readonly #idleAt = new Map<string, number>();
  #lastNow = 0;
  #droppedFrames = 0;
  #evictions = 0;
  #repairs = 0;
  #frames = 0;

  constructor(options: CandleHubOptions, log: HubLogger = NO_LOG) {
    this.#options = options;
    this.#log = log;
  }

  get connections(): number {
    return this.#subscriptions.size;
  }

  get hasRetainedIdle(): boolean {
    return this.#idleAt.size > 0;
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

  get stats(): { connections: number; keys: number; frames: number; droppedFrames: number; evictions: number; repairs: number } {
    return {
      connections: this.#subscriptions.size,
      keys: this.activeKeys.length,
      frames: this.#frames,
      droppedFrames: this.#droppedFrames,
      evictions: this.#evictions,
      repairs: this.#repairs,
    };
  }

  #addSubscription(sub: Subscription): void {
    this.#subscriptions.add(sub);
    let bucket = this.#byKey.get(sub.key);
    if (!bucket) {
      bucket = new Set();
      this.#byKey.set(sub.key, bucket);
    }
    bucket.add(sub);
  }

  #removeSubscription(sub: Subscription): boolean {
    const removed = this.#subscriptions.delete(sub);
    if (!removed) return false;
    const bucket = this.#byKey.get(sub.key);
    if (bucket) {
      bucket.delete(sub);
      if (bucket.size === 0) this.#byKey.delete(sub.key);
    }
    return true;
  }

  get activeKeys(): { marketId: string; interval: MuxInterval }[] {
    const out: { marketId: string; interval: MuxInterval }[] = [];
    for (const subs of this.#byKey.values()) {
      for (const sub of subs) {
        if (!sub.closed) {
          out.push({ marketId: sub.marketId, interval: sub.interval });
          break;
        }
      }
    }
    return out;
  }

  sweepIdle(now: number): void {
    this.#noteNow(now);
  }

  attach(marketId: string, interval: MuxInterval, sink: DepthSink, now: number = Date.now()): (() => void) | null {
    this.#noteNow(now);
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

    const key = keyOf(marketId, interval);
    const sub: Subscription = { key, marketId, interval, sink, attachedAt: this.#fanOutId, lagTicks: 0, lagging: false, closed: false };
    this.#addSubscription(sub);
    this.#notifyConnections();

    this.#idleAt.delete(key);
    if (this.#unavailable.has(key)) this.#write(sub, statusFrame(marketId, interval));
    else if (!this.#sendState(sub, now)) this.#options.onDemand?.(marketId, interval);

    return () => {
      sub.closed = true;
      const removed = this.#removeSubscription(sub);
      this.#forgetIdleKey(marketId, interval);
      if (removed) this.#notifyConnections();
    };
  }

  resync(sink: DepthSink, now: number = Date.now()): 'sent' | 'deferred' | 'absent' | 'not_subscribed' {
    this.#noteNow(now);
    let sub: Subscription | undefined;
    for (const s of this.#subscriptions) {
      if (s.sink === sink && !s.closed) {
        sub = s;
        break;
      }
    }
    if (!sub) return 'not_subscribed';
    if (this.#unavailable.has(sub.key)) {
      this.#write(sub, statusFrame(sub.marketId, sub.interval));
      return 'sent';
    }
    if (this.#overHighWater(sub)) {
      sub.lagging = true;
      return 'deferred';
    }
    if (!this.#sendState(sub, now)) return 'absent';
    this.#repairs += 1;
    return 'sent';
  }

  ingest(marketId: string, interval: MuxInterval, candles: readonly WireCandle[], now: number): void {
    const key = keyOf(marketId, interval);
    const idle = this.#idleAt.has(key);
    this.#noteNow(now);
    const watching = this.#hasSubscriber(key);
    if (!watching && !idle) return;
    const wasUnavailable = this.#unavailable.delete(key);

    const span = MUX_INTERVAL_MS[interval];
    const prev = this.#cache.get(key);
    const byT = new Map<number, CachedCandle>();
    const changed = new Map<number, CachedCandle>();
    for (const old of prev ?? []) {
      const closed = old.t + span <= now;
      const next = closed === old.closed ? old : { ...old, closed };
      byT.set(next.t, next);
      if (next !== old) changed.set(next.t, next);
    }
    const lastSeen = new Map<number, CachedCandle>((prev ?? []).map((c) => [c.t, c]));
    for (const candle of [...candles].sort((a, b) => a.t - b.t)) {
      const next: CachedCandle = { ...candle, closed: candle.t + span <= now };
      if (sameCandle(lastSeen.get(next.t), next)) changed.delete(next.t);
      else changed.set(next.t, next);
      byT.set(next.t, next);
    }
    const kept = [...byT.values()].sort((a, b) => a.t - b.t).slice(-KEEP);
    if (kept.length === 0) return;
    if (!sameCandles(prev, kept)) this.#snapshotFrames.delete(key);
    this.#cache.set(key, kept);
    const bucket = Math.floor(now / span);
    const was = this.#bucket.get(key);
    this.#bucket.set(key, bucket);
    if (!watching) {
      if (isPublishedRetain(this.#options.retainMs)) this.#idleAt.set(key, now);
      return;
    }

    const live = [...changed.values()].filter((c) => kept.some((k) => k.t === c.t)).sort((a, b) => a.t - b.t);
    const newest = kept.at(-1);
    const quietNewBucket = live.length === 0 && was !== undefined && bucket > was;
    if (quietNewBucket && newest) live.push(newest);
    const liveFrames = live.map((candle) => candleFrame(marketId, interval, candle));
    const subs = this.#byKey.get(key);
    if (!subs || subs.size === 0) return;
    const tick = ++this.#fanOutId;
    for (const sub of subs) {
      if (sub.closed || sub.attachedAt >= tick) continue;
      if (wasUnavailable) {
        this.#sendState(sub, now);
        continue;
      }
      if (this.#overHighWater(sub)) {
        sub.lagging = true;
        sub.lagTicks += 1;
        if (liveFrames.length > 0) this.#droppedFrames += 1;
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
      if (sub.lagging) {
        sub.lagging = false;
        this.#repairs += 1;
        this.#sendState(sub, now);
        continue;
      }
      for (const frame of liveFrames) {
        if (sub.closed) break;
        this.#write(sub, frame);
      }
    }
  }

  markUnavailable(marketId: string, interval: MuxInterval): void {
    const key = keyOf(marketId, interval);
    if (this.#unavailable.has(key)) return;
    const watching = this.#hasSubscriber(key);
    if (!watching && !this.#idleAt.has(key)) return;
    this.#unavailable.add(key);
    this.#cache.delete(key);
    this.#snapshotFrames.delete(key);
    this.#bucket.delete(key);
    if (!watching) return;
    const subs = this.#byKey.get(key);
    if (!subs || subs.size === 0) return;
    const frame = statusFrame(marketId, interval);
    const tick = ++this.#fanOutId;
    for (const sub of subs) {
      if (!sub.closed && sub.attachedAt < tick) this.#write(sub, frame);
    }
  }

  closeAll(code: number, reason: string): void {
    for (const sub of [...this.#subscriptions]) this.#evict(sub, code, reason);
    this.#byKey.clear();
    this.#cache.clear();
    this.#snapshotFrames.clear();
    this.#bucket.clear();
    this.#unavailable.clear();
    this.#idleAt.clear();
  }

  #hasSubscriber(key: string): boolean {
    const subs = this.#byKey.get(key);
    if (!subs) return false;
    for (const sub of subs) {
      if (!sub.closed) return true;
    }
    return false;
  }

  #forgetIdleKey(marketId: string, interval: MuxInterval): void {
    const key = keyOf(marketId, interval);
    if (this.#hasSubscriber(key)) {
      this.#idleAt.delete(key);
      return;
    }
    if (!isPublishedRetain(this.#options.retainMs)) {
      this.#cache.delete(key);
      this.#snapshotFrames.delete(key);
      this.#bucket.delete(key);
      this.#unavailable.delete(key);
      this.#idleAt.delete(key);
      this.#log.info({ marketId, interval }, 'ws: candle cache dropped — no subscribers');
      return;
    }
    this.#idleAt.set(key, this.#lastNow);
  }

  #noteNow(now: number): void {
    this.#lastNow = now;
    this.#expireIdle(now);
  }

  #expireIdle(now: number): void {
    const retain = this.#options.retainMs;
    if (!isPublishedRetain(retain)) return;
    for (const [key, at] of this.#idleAt) {
      if (now - at >= retain) {
        this.#idleAt.delete(key);
        this.#cache.delete(key);
        this.#snapshotFrames.delete(key);
        this.#bucket.delete(key);
        this.#unavailable.delete(key);
      }
    }
  }

  #overHighWater(sub: Subscription): boolean {
    const limit = this.#options.highWaterBytes;
    return isPublishedHighWaterBytes(limit) && sub.sink.bufferedBytes > limit;
  }

  #stateFrames(key: string, marketId: string, interval: MuxInterval): readonly string[] | null {
    const cached = this.#cache.get(key);
    if (!cached || cached.length === 0) return null;
    let frames = this.#snapshotFrames.get(key);
    if (frames === undefined) {
      frames = cached.map((candle) => candleFrame(marketId, interval, candle));
      this.#snapshotFrames.set(key, frames);
    }
    return frames;
  }

  #sendState(sub: Subscription, _now: number): boolean {
    const frames = this.#stateFrames(sub.key, sub.marketId, sub.interval);
    if (!frames) return false;
    for (const frame of frames) {
      if (sub.closed) break;
      this.#write(sub, frame);
    }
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
    const removed = this.#removeSubscription(sub);
    try {
      sub.sink.close(code, reason);
    } catch {}
    this.#forgetIdleKey(sub.marketId, sub.interval);
    if (removed) this.#notifyConnections();
  }
}

function candleFrame(marketId: string, interval: MuxInterval, candle: CachedCandle): string {
  return JSON.stringify({
    type: 'candle',
    marketId,
    interval,
    t: candle.t,
    o: candle.o,
    h: candle.h,
    l: candle.l,
    c: candle.c,
    v: candle.v,
    closed: candle.closed,
  });
}

function statusFrame(marketId: string, interval: MuxInterval): string {
  return JSON.stringify({ type: 'status', code: CANDLES_UNAVAILABLE, marketId, interval });
}
