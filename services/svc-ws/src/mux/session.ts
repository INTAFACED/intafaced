import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_GOING_AWAY, CLOSE_POLICY, CLOSE_TRY_LATER, type DepthHub, type DepthSink, type HubLogger } from '../depth/hub.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import type { TradeHub } from '../trade/hub.js';
import type { CandleHub } from './candle-hub.js';
import {
  isPublishedMuxLimit,
  isSlowConsumerReason,
  MUX_MAX_PENDING_OPS,
  parseChannel,
  parseOp,
  subscriptionKey,
  type ChannelSpec,
  type MuxErrorCode,
  type MuxVerb,
  type ParsedOp,
} from './protocol.js';
import { publishedPositiveMs } from './idle.js';
import type { MarketResolver, ResolvedMarket } from './resolver.js';
import type { MarkHub } from './mark-hub.js';
import type { TickerHub } from './ticker-hub.js';
import {
  FRESHNESS_LIMIT_KEY,
  FRESHNESS_LIMIT_UNSET,
  MARK_UNAVAILABLE,
  isPublishedFreshnessSeconds,
  markFrame,
  markIsStale,
  type MarkFeed,
  type PublishedMark,
} from '../public/futures-mark.js';

export interface MuxSocket {
  readonly bufferedBytes: number;
  send(frame: string): void;
  close(code: number, reason: string): void;
}

export interface MuxSessionDeps {
  readonly depth: DepthHub;
  readonly trades: TradeHub;
  readonly tickers: TickerHub;
  readonly candles: CandleHub;
  readonly marks: MarkHub;
  readonly resolver: MarketResolver;
  readonly maxSubscriptions: number | undefined;
  readonly maxOpsPerSecond: number | undefined;
  readonly highWaterBytes: number | undefined;
  readonly idleMs?: number;
  readonly log: HubLogger;
  readonly clock?: () => number;
  readonly markFeed?: MarkFeed;
  readonly markFreshnessSeconds?: number;
}

interface Entry {
  readonly key: string;
  readonly spec: ChannelSpec;
  readonly sink: DepthSink;
  readonly marketId: string | null;
  detach: (() => void) | null;
}

type ResultBase = {
  readonly i: number;
  readonly ch?: ChannelSpec['ch'];
  readonly market?: string;
  readonly symbol?: string;
  readonly interval?: string;
};
type Result = ResultBase &
  ({ readonly ok: true; readonly note?: string } | { readonly ok: false; readonly code: MuxErrorCode; readonly message: string });

type ResolvedOutcome = { readonly ok: true; readonly market: ResolvedMarket | null } | { readonly ok: false; readonly err: unknown };

type PreparedSubscribe =
  | { readonly kind: 'invalid'; readonly result: Result }
  | { readonly kind: 'channel'; readonly spec: Exclude<ChannelSpec, { ch: 'futures.mark' }>; readonly resolved: ResolvedOutcome | null }
  | {
      readonly kind: 'mark';
      readonly spec: Extract<ChannelSpec, { ch: 'futures.mark' }>;
      readonly limit: number | undefined;
      readonly resolved: ResolvedOutcome | null;
      readonly mark: PublishedMark | null;
      readonly feedFailed: boolean;
    };

interface EnvelopeSlot {
  readonly head: string;
  raw: string | null;
  wrapped: string;
  refs: number;
}

export interface MuxEnvelopeHandle {
  wrap(frame: string): string;
  release(): void;
}

export class MuxEnvelopeCache {
  readonly #slots = new Map<string, EnvelopeSlot>();
  #hits = 0;
  #misses = 0;

  get size(): number {
    return this.#slots.size;
  }

  get hits(): number {
    return this.#hits;
  }

  get misses(): number {
    return this.#misses;
  }

  acquire(head: string): MuxEnvelopeHandle {
    let slot = this.#slots.get(head);
    if (!slot) {
      slot = { head, raw: null, wrapped: '', refs: 0 };
      this.#slots.set(head, slot);
    }
    slot.refs += 1;
    let released = false;
    return {
      wrap: (frame: string): string => {
        if (slot.raw === frame) {
          this.#hits += 1;
          return slot.wrapped;
        }
        const wrapped = `${slot.head},"data":${frame}}`;
        slot.raw = frame;
        slot.wrapped = wrapped;
        this.#misses += 1;
        return wrapped;
      },
      release: (): void => {
        if (released) return;
        released = true;
        slot.refs -= 1;
        if (slot.refs === 0) {
          this.#slots.delete(head);
        }
      },
    };
  }
}

const hubEnvelopeCaches = new WeakMap<object, MuxEnvelopeCache>();

export function muxEnvelopeCacheFor(hub: object): MuxEnvelopeCache {
  let cache = hubEnvelopeCaches.get(hub);
  if (!cache) {
    cache = new MuxEnvelopeCache();
    hubEnvelopeCaches.set(hub, cache);
  }
  return cache;
}

function serverTimes(receivedAtMs: number, sentAtMs: number): { receivedAt: number; sentAt: number } {
  const receivedAt = Math.trunc(receivedAtMs);
  return { receivedAt, sentAt: Math.max(receivedAt, Math.trunc(sentAtMs)) };
}

export class MuxSession {
  readonly #socket: MuxSocket;
  readonly #deps: MuxSessionDeps;
  readonly #clock: () => number;
  readonly #subs = new Map<string, Entry>();
  readonly #aliases = new Map<string, string>();

  #closed = false;
  #tokens = 0;
  #lastRefill = 0;
  #pendingOps = 0;
  #emptySince: number | null = null;
  #chain: Promise<void> = Promise.resolve();
  #attaching: { key: string; refusal: { code: number; reason: string } | null } | null = null;

  constructor(socket: MuxSocket, deps: MuxSessionDeps) {
    this.#socket = socket;
    this.#deps = deps;
    this.#clock = deps.clock ?? Date.now;
  }

  get subscriptions(): number {
    return this.#subs.size;
  }

  get closed(): boolean {
    return this.#closed;
  }

  start(): boolean {
    const { maxSubscriptions, maxOpsPerSecond, highWaterBytes } = this.#deps;
    if (!isPublishedHighWaterBytes(highWaterBytes)) return this.#refuse(WS_COPY.highWaterBytesUnset);
    if (!isPublishedMuxLimit(maxSubscriptions)) return this.#refuse(WS_COPY.muxMaxSubscriptionsUnset);
    if (!isPublishedMuxLimit(maxOpsPerSecond)) return this.#refuse(WS_COPY.muxMaxOpsUnset);
    this.#tokens = maxOpsPerSecond;
    this.#lastRefill = this.#clock();
    this.#emptySince = this.#lastRefill;
    return true;
  }

  idleExpired(now: number): boolean {
    const idleMs = this.#deps.idleMs;
    if (!publishedPositiveMs(idleMs)) return false;
    return !this.#closed && this.#emptySince !== null && this.#pendingOps === 0 && now - this.#emptySince >= idleMs;
  }

  closeIdle(): void {
    this.#closeSocket(CLOSE_POLICY, resolveWsCopy(WS_COPY.muxIdle));
  }

  #noteSubscriptions(): void {
    if (this.#subs.size > 0) this.#emptySince = null;
    else if (this.#emptySince === null) this.#emptySince = this.#clock();
  }

  #refuse(copyKey: string): false {
    this.#closeSocket(CLOSE_POLICY, resolveWsCopy(copyKey));
    return false;
  }

  onMessage(text: string): void {
    if (this.#closed) return;
    const receivedAt = this.#clock();
    const parsed = parseOp(text);
    const cost = parsed.ok === true ? parsed.channels.length : 1;
    const budget = this.#takeBudget(cost);
    if (budget === 'over_channel_count') {
      const rate = this.#deps.maxOpsPerSecond;
      this.#sendError(
        'bad_request',
        `an operation of ${cost} channels costs ${cost}, above the published budget of ${rate} operations a second`,
        parsed.ok === 'ignored' ? undefined : parsed.id,
        receivedAt,
      );
      this.#closeSocket(CLOSE_POLICY, resolveWsCopy(WS_COPY.muxRateLimited));
      return;
    }
    if (budget !== 'ok') {
      this.#closeSocket(CLOSE_POLICY, resolveWsCopy(WS_COPY.muxRateLimited));
      return;
    }
    if (parsed.ok === 'ignored') return;
    if (!parsed.ok) {
      this.#sendError(parsed.code, parsed.message, parsed.id, receivedAt);
      return;
    }
    if (this.#pendingOps >= MUX_MAX_PENDING_OPS) {
      this.#closeSocket(CLOSE_POLICY, resolveWsCopy(WS_COPY.muxBacklog));
      return;
    }
    this.#pendingOps += 1;
    this.#chain = this.#chain
      .then(() => this.#run(parsed, receivedAt))
      .catch((err: unknown) => {
        this.#deps.log.warn({ err: String(err) }, 'ws: mux operation failed');
        this.#sendError('unavailable', 'operation failed', parsed.id, receivedAt);
      })
      .finally(() => {
        this.#pendingOps -= 1;
      });
  }

  onBinary(): void {
    if (this.#closed) return;
    if (this.#takeBudget(1) !== 'ok') {
      this.#closeSocket(CLOSE_POLICY, resolveWsCopy(WS_COPY.muxRateLimited));
      return;
    }
    this.#sendError('bad_request', 'binary frames are not accepted; send JSON text', undefined, this.#clock());
  }

  onClose(): void {
    this.#closed = true;
    this.#releaseAll();
  }

  #takeBudget(cost: number): 'ok' | 'empty' | 'over_channel_count' {
    const rate = this.#deps.maxOpsPerSecond;
    if (!isPublishedMuxLimit(rate)) return 'empty';
    const now = this.#clock();
    const elapsed = Math.max(0, now - this.#lastRefill);
    this.#lastRefill = now;
    this.#tokens = Math.min(rate, this.#tokens + (elapsed / 1000) * rate);
    const price = Math.max(1, cost);
    if (price > rate) return 'over_channel_count';
    if (this.#tokens < price) return 'empty';
    this.#tokens -= price;
    return 'ok';
  }

  async #run(op: Extract<ParsedOp, { ok: true }>, receivedAt: number): Promise<void> {
    if (this.#closed) return;
    const results: Result[] = [];
    if (op.verb === 'subscribe') {
      const prepared = await this.#prepareSubscribes(op.channels);
      if (this.#closed) return;
      for (let i = 0; i < prepared.length; i += 1) {
        if (this.#closed) return;
        const item = prepared[i];
        if (!item) continue;
        results.push(this.#commitPrepared(item, i));
      }
    } else {
      for (let i = 0; i < op.channels.length; i += 1) {
        if (this.#closed) return;
        const parsed = parseChannel(op.channels[i]);
        if (!parsed.ok) {
          results.push({ i, ok: false, code: parsed.code, message: parsed.message });
          continue;
        }
        results.push(this.#applySync(op.verb, parsed.spec, i));
      }
    }
    if (this.#closed) return;
    const ack: Record<string, unknown> = { op: 'ack', for: op.verb };
    if (op.id !== undefined) ack.id = op.id;
    ack.results = results;
    Object.assign(ack, serverTimes(receivedAt, this.#clock()));
    this.#sendControl(JSON.stringify(ack));
  }

  async #prepareSubscribes(channels: readonly unknown[]): Promise<PreparedSubscribe[]> {
    const resolutions = new Map<string, Promise<ResolvedOutcome>>();
    const resolveOnce = (input: string): Promise<ResolvedOutcome> => {
      let pending = resolutions.get(input);
      if (!pending) {
        pending = this.#deps.resolver.resolve(input).then(
          (market): ResolvedOutcome => ({ ok: true, market }),
          (err: unknown): ResolvedOutcome => ({ ok: false, err }),
        );
        resolutions.set(input, pending);
      }
      return pending;
    };

    return Promise.all(
      channels.map(async (raw, i): Promise<PreparedSubscribe> => {
        const parsed = parseChannel(raw);
        if (!parsed.ok) {
          return { kind: 'invalid', result: { i, ok: false, code: parsed.code, message: parsed.message } };
        }
        const { spec } = parsed;
        if (spec.ch === 'futures.mark') {
          const limit = this.#deps.markFreshnessSeconds;
          if (!isPublishedFreshnessSeconds(limit)) {
            return { kind: 'mark', spec, limit, resolved: null, mark: null, feedFailed: false };
          }
          const resolved = await resolveOnce(spec.symbol);
          if (this.#closed || !resolved.ok || resolved.market === null) {
            return { kind: 'mark', spec, limit, resolved, mark: null, feedFailed: false };
          }
          const feed = this.#deps.markFeed;
          if (!feed) {
            return { kind: 'mark', spec, limit, resolved, mark: null, feedFailed: true };
          }
          try {
            const mark = await feed.read(spec.symbol);
            return { kind: 'mark', spec, limit, resolved, mark, feedFailed: false };
          } catch {
            return { kind: 'mark', spec, limit, resolved, mark: null, feedFailed: true };
          }
        }
        if (spec.market === undefined) {
          return { kind: 'channel', spec, resolved: null };
        }
        const resolved = await resolveOnce(spec.market);
        return { kind: 'channel', spec, resolved };
      }),
    );
  }

  #commitPrepared(item: PreparedSubscribe, i: number): Result {
    if (item.kind === 'invalid') return item.result;
    try {
      if (item.kind === 'mark') return this.#commitSubscribeMark(item, i);
      return this.#commitSubscribeChannel(item.spec, item.resolved, i);
    } catch (err) {
      this.#deps.log.warn({ err: String(err), ch: item.spec.ch }, 'ws: mux channel operation failed');
      return fail(i, item.spec, null, 'unavailable', 'the market listing could not be read');
    }
  }

  #applySync(verb: Exclude<MuxVerb, 'subscribe'>, spec: ChannelSpec, i: number): Result {
    try {
      switch (verb) {
        case 'unsubscribe':
          return this.#unsubscribe(spec, i);
        case 'resync':
          return this.#resync(spec, i);
      }
    } catch (err) {
      this.#deps.log.warn({ err: String(err), ch: spec.ch }, 'ws: mux channel operation failed');
      return fail(i, spec, null, 'unavailable', 'the market listing could not be read');
    }
  }

  #commitSubscribeChannel(spec: Exclude<ChannelSpec, { ch: 'futures.mark' }>, resolved: ResolvedOutcome | null, i: number): Result {
    let marketId: string | null = null;
    let symbol: string | null = null;
    if (spec.market !== undefined) {
      if (resolved === null) return fail(i, spec, null, 'unavailable', 'the market listing could not be read');
      if (!resolved.ok) throw resolved.err;
      if (this.#closed) return fail(i, spec, null, 'unavailable', 'connection closing');
      if (resolved.market === null) return fail(i, spec, null, 'unknown_market', 'no such market');
      marketId = resolved.market.id;
      symbol = resolved.market.symbol;
    }

    const key = subscriptionKey(spec, marketId);
    if (this.#subs.has(key)) return ok(i, spec, marketId, symbol, 'already subscribed');

    const max = this.#deps.maxSubscriptions;
    if (isPublishedMuxLimit(max) && this.#subs.size >= max) {
      return fail(i, spec, marketId, 'subscription_limit', `this connection may hold at most ${max} subscriptions`);
    }

    const { sink, release } = this.#sinkFor(key, spec, marketId);
    const entry: Entry = { key, spec, sink, marketId, detach: null };
    this.#attaching = { key, refusal: null };
    let detach: (() => void) | null;
    try {
      detach = this.#attach(spec, marketId, sink);
    } catch (err) {
      this.#attaching = null;
      release();
      throw err;
    }
    const refusal = this.#attaching.refusal;
    this.#attaching = null;

    if (detach === null) {
      release();
      const reason = refusal?.reason ?? 'refused';
      if (refusal && refusal.code === CLOSE_TRY_LATER && reason === resolveWsCopy(WS_COPY.atCapacity)) {
        return fail(i, spec, marketId, 'at_capacity', 'the server is at capacity for this channel; try again later');
      }
      return fail(i, spec, marketId, 'unavailable', reason);
    }
    const hubDetach = detach;
    entry.detach = () => {
      release();
      hubDetach();
    };
    this.#subs.set(key, entry);
    this.#noteSubscriptions();
    if (marketId !== null && spec.market !== undefined && spec.market !== marketId) this.#aliases.set(spec.market, marketId);
    if (marketId !== null && symbol !== null) this.#aliases.set(symbol, marketId);
    return ok(i, spec, marketId, symbol);
  }

  #commitSubscribeMark(item: Extract<PreparedSubscribe, { kind: 'mark' }>, i: number): Result {
    const { spec, limit, resolved, mark, feedFailed } = item;
    if (!isPublishedFreshnessSeconds(limit)) {
      return fail(i, spec, null, FRESHNESS_LIMIT_UNSET, `${FRESHNESS_LIMIT_KEY} is unset`);
    }
    if (resolved === null) return fail(i, spec, null, 'unavailable', 'the market listing could not be read');
    if (!resolved.ok) throw resolved.err;
    if (this.#closed) return fail(i, spec, null, 'unavailable', 'connection closing');
    if (resolved.market === null) return fail(i, spec, null, 'unknown_market', `no such market ${spec.symbol}`);
    if (feedFailed || mark === null || mark.symbol !== spec.symbol) {
      return fail(i, spec, resolved.market.id, MARK_UNAVAILABLE, `no mark feed for ${spec.symbol}`);
    }
    const frame = markFrame(mark);
    if (frame === null) return fail(i, spec, resolved.market.id, MARK_UNAVAILABLE, `no mark feed for ${spec.symbol}`);
    if (markIsStale(mark.observedAt, this.#clock(), limit)) {
      return ok(i, spec, resolved.market.id, spec.symbol, 'stale');
    }
    this.#socket.send(JSON.stringify(frame));
    return ok(i, spec, resolved.market.id, spec.symbol);
  }

  #attach(spec: ChannelSpec, marketId: string | null, sink: DepthSink): (() => void) | null {
    switch (spec.ch) {
      case 'book':
        return this.#deps.depth.attach(marketId as string, sink, { mux: true });
      case 'trades':
        return this.#deps.trades.attach(marketId as string, sink, { mux: true });
      case 'candles':
        return this.#deps.candles.attach(marketId as string, spec.interval, sink, this.#clock());
      case 'ticker':
        return this.#deps.tickers.attach(marketId, sink, this.#clock());
      case 'marks':
        return this.#deps.marks.attach(sink);
      case 'futures.mark':
        return null;
    }
  }

  #lookup(spec: ChannelSpec): { key: string; entry: Entry | undefined; marketId: string | null } {
    if (spec.ch === 'futures.mark') {
      const key = subscriptionKey(spec, null);
      return { key, entry: this.#subs.get(key), marketId: null };
    }
    const marketId = spec.market === undefined ? null : (this.#aliases.get(spec.market) ?? spec.market);
    const key = subscriptionKey(spec, marketId);
    return { key, entry: this.#subs.get(key), marketId };
  }

  #unsubscribe(spec: ChannelSpec, i: number): Result {
    const { key, entry, marketId } = this.#lookup(spec);
    if (!entry) return fail(i, spec, marketId, 'not_subscribed', 'no such subscription on this connection');
    this.#drop(key, entry);
    return ok(i, spec, marketId, null);
  }

  #resync(spec: ChannelSpec, i: number): Result {
    const { entry, marketId } = this.#lookup(spec);
    if (!entry) return fail(i, spec, marketId, 'not_subscribed', 'no such subscription on this connection');
    switch (spec.ch) {
      case 'book': {
        const outcome = this.#deps.depth.resync(entry.sink);
        return outcomeResult(i, spec, marketId, outcome === 'not_subscribed' ? 'absent' : outcome);
      }
      case 'candles':
        return outcomeResult(i, spec, marketId, this.#deps.candles.resync(entry.sink, this.#clock()));
      case 'ticker':
        return outcomeResult(i, spec, marketId, this.#deps.tickers.resync(entry.sink, this.#clock()));
      case 'marks':
        return outcomeResult(i, spec, marketId, this.#deps.marks.resync(entry.sink));
      case 'trades':
        return fail(i, spec, marketId, 'unsupported', 'trades are a tape of independent prints; there is nothing to resync');
      case 'futures.mark':
        return fail(i, spec, marketId, 'unsupported', 'a mark is one observation; there is nothing to resync');
    }
  }

  #hubFor(ch: Exclude<ChannelSpec['ch'], 'futures.mark'>): object {
    switch (ch) {
      case 'book':
        return this.#deps.depth;
      case 'trades':
        return this.#deps.trades;
      case 'candles':
        return this.#deps.candles;
      case 'ticker':
        return this.#deps.tickers;
      case 'marks':
        return this.#deps.marks;
    }
  }

  #sinkFor(
    key: string,
    spec: Exclude<ChannelSpec, { ch: 'futures.mark' }>,
    marketId: string | null,
  ): { readonly sink: DepthSink; readonly release: () => void } {
    const head =
      `{"ch":${JSON.stringify(spec.ch)}` +
      (marketId === null ? '' : `,"market":${JSON.stringify(marketId)}`) +
      (spec.ch === 'candles' ? `,"interval":${JSON.stringify(spec.interval)}` : '');
    const envelope = muxEnvelopeCacheFor(this.#hubFor(spec.ch)).acquire(head);
    const socket = this.#socket;
    const sink: DepthSink = {
      get bufferedBytes() {
        return socket.bufferedBytes;
      },
      send: (frame: string) => {
        if (this.#closed) return;
        socket.send(envelope.wrap(frame));
      },
      close: (code: number, reason: string) => this.#onChannelClosed(key, spec, marketId, code, reason),
    };
    return { sink, release: envelope.release };
  }

  #onChannelClosed(key: string, spec: ChannelSpec, marketId: string | null, code: number, reason: string): void {
    if (this.#attaching?.key === key) {
      this.#attaching.refusal = { code, reason };
      return;
    }
    if (code === CLOSE_GOING_AWAY) {
      this.#closeSocket(CLOSE_GOING_AWAY, reason);
      return;
    }
    if (code === CLOSE_TRY_LATER && isSlowConsumerReason(reason)) {
      this.#closeSocket(CLOSE_TRY_LATER, reason);
      return;
    }
    const entry = this.#subs.get(key);
    if (entry) {
      entry.detach?.();
      this.#subs.delete(key);
      this.#noteSubscriptions();
    }
    const error: MuxErrorCode = code === CLOSE_POLICY && reason === resolveWsCopy(WS_COPY.unknownMarket) ? 'unknown_market' : 'unavailable';
    this.#sendControl(
      JSON.stringify({
        op: 'error',
        code: error,
        message: reason,
        ch: spec.ch,
        ...(marketId === null ? {} : { market: marketId }),
        ...(spec.ch === 'candles' ? { interval: spec.interval } : {}),
      }),
    );
  }

  #drop(key: string, entry: Entry): void {
    this.#subs.delete(key);
    this.#noteSubscriptions();
    entry.detach?.();
    for (const [alias, id] of this.#aliases) if (id === entry.marketId && !this.#hasOtherFor(id)) this.#aliases.delete(alias);
  }

  #hasOtherFor(marketId: string): boolean {
    for (const entry of this.#subs.values()) if (entry.marketId === marketId) return true;
    return false;
  }

  #releaseAll(): void {
    for (const entry of [...this.#subs.values()]) entry.detach?.();
    this.#subs.clear();
    this.#aliases.clear();
  }

  #sendError(code: MuxErrorCode, message: string, id: string | undefined, receivedAt: number): void {
    this.#sendControl(
      JSON.stringify({ op: 'error', code, message, ...(id === undefined ? {} : { id }), ...serverTimes(receivedAt, this.#clock()) }),
    );
  }

  #sendControl(frame: string): void {
    if (this.#closed) return;
    const limit = this.#deps.highWaterBytes;
    if (isPublishedHighWaterBytes(limit) && this.#socket.bufferedBytes > limit) {
      this.#closeSocket(CLOSE_TRY_LATER, `slow consumer: outbound buffer over ${limit} bytes`);
      return;
    }
    try {
      this.#socket.send(frame);
    } catch {
      this.#closeSocket(CLOSE_GOING_AWAY, 'send failed');
    }
  }

  #closeSocket(code: number, reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#releaseAll();
    try {
      this.#socket.close(code, reason);
    } catch {}
  }

  close(code: number, reason: string): void {
    this.#closeSocket(code, reason);
  }
}

function ok(i: number, spec: ChannelSpec, marketId: string | null, symbol: string | null, note?: string): Result {
  return {
    i,
    ch: spec.ch,
    ...(marketId === null ? {} : { market: marketId }),
    ...(symbol === null ? {} : { symbol }),
    ...(spec.ch === 'candles' ? { interval: spec.interval } : {}),
    ok: true,
    ...(note === undefined ? {} : { note }),
  };
}

function fail(i: number, spec: ChannelSpec, marketId: string | null, code: MuxErrorCode, message: string): Result {
  return {
    i,
    ch: spec.ch,
    ...(marketId === null ? {} : { market: marketId }),
    ...(spec.ch === 'candles' ? { interval: spec.interval } : {}),
    ...(spec.ch === 'futures.mark' ? { symbol: spec.symbol } : {}),
    ok: false,
    code,
    message,
  };
}

function outcomeResult(
  i: number,
  spec: ChannelSpec,
  marketId: string | null,
  outcome: 'sent' | 'pending' | 'deferred' | 'absent' | 'not_subscribed',
): Result {
  switch (outcome) {
    case 'sent':
      return ok(i, spec, marketId, null, 'snapshot sent');
    case 'pending':
      return ok(i, spec, marketId, null, 'the connect snapshot is still on its way');
    case 'deferred':
      return ok(i, spec, marketId, null, 'socket is over its buffer limit; the snapshot follows once it drains');
    case 'absent':
    case 'not_subscribed':
      return ok(i, spec, marketId, null, 'nothing to send: no live state is held for this channel');
  }
}
