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
import type { MarketResolver } from './resolver.js';
import type { PriceHub } from './price-hub.js';
import type { TickerHub } from './ticker-hub.js';
import {
  FRESHNESS_LIMIT_KEY,
  FRESHNESS_LIMIT_UNSET,
  MARK_UNAVAILABLE,
  isPublishedFreshnessSeconds,
  markFrame,
  markIsStale,
  type MarkFeed,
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
  readonly prices: PriceHub;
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
    const results: Result[] = [];
    for (let i = 0; i < op.channels.length; i += 1) {
      if (this.#closed) return;
      const parsed = parseChannel(op.channels[i]);
      if (!parsed.ok) {
        results.push({ i, ok: false, code: parsed.code, message: parsed.message });
        continue;
      }
      results.push(await this.#apply(op.verb, parsed.spec, i));
    }
    if (this.#closed) return;
    const ack: Record<string, unknown> = { op: 'ack', for: op.verb };
    if (op.id !== undefined) ack.id = op.id;
    ack.results = results;
    Object.assign(ack, serverTimes(receivedAt, this.#clock()));
    this.#sendControl(JSON.stringify(ack));
  }

  async #apply(verb: MuxVerb, spec: ChannelSpec, i: number): Promise<Result> {
    try {
      switch (verb) {
        case 'subscribe':
          return await this.#subscribe(spec, i);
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

  async #subscribe(spec: ChannelSpec, i: number): Promise<Result> {
    if (spec.ch === 'futures.mark') return this.#subscribeMark(spec, i);
    let marketId: string | null = null;
    let symbol: string | null = null;
    if (spec.market !== undefined) {
      const resolved = await this.#deps.resolver.resolve(spec.market);
      if (this.#closed) return fail(i, spec, null, 'unavailable', 'connection closing');
      if (resolved === null) return fail(i, spec, null, 'unknown_market', 'no such market');
      marketId = resolved.id;
      symbol = resolved.symbol;
    }

    const key = subscriptionKey(spec, marketId);
    if (this.#subs.has(key)) return ok(i, spec, marketId, symbol, 'already subscribed');

    const max = this.#deps.maxSubscriptions;
    if (isPublishedMuxLimit(max) && this.#subs.size >= max) {
      return fail(i, spec, marketId, 'subscription_limit', `this connection may hold at most ${max} subscriptions`);
    }

    const sink = this.#sinkFor(key, spec, marketId);
    const entry: Entry = { key, spec, sink, marketId, detach: null };
    this.#attaching = { key, refusal: null };
    const detach = this.#attach(spec, marketId, sink);
    const refusal = this.#attaching.refusal;
    this.#attaching = null;

    if (detach === null) {
      const reason = refusal?.reason ?? 'refused';
      if (refusal && refusal.code === CLOSE_TRY_LATER && reason === resolveWsCopy(WS_COPY.atCapacity)) {
        return fail(i, spec, marketId, 'at_capacity', 'the server is at capacity for this channel; try again later');
      }
      return fail(i, spec, marketId, 'unavailable', reason);
    }
    entry.detach = detach;
    this.#subs.set(key, entry);
    this.#noteSubscriptions();
    if (marketId !== null && spec.market !== undefined && spec.market !== marketId) this.#aliases.set(spec.market, marketId);
    if (marketId !== null && symbol !== null) this.#aliases.set(symbol, marketId);
    return ok(i, spec, marketId, symbol);
  }

  async #subscribeMark(spec: Extract<ChannelSpec, { ch: 'futures.mark' }>, i: number): Promise<Result> {
    const limit = this.#deps.markFreshnessSeconds;
    if (!isPublishedFreshnessSeconds(limit)) {
      return fail(i, spec, null, FRESHNESS_LIMIT_UNSET, `${FRESHNESS_LIMIT_KEY} is unset`);
    }
    const resolved = await this.#deps.resolver.resolve(spec.symbol);
    if (this.#closed) return fail(i, spec, null, 'unavailable', 'connection closing');
    if (resolved === null) return fail(i, spec, null, 'unknown_market', `no such market ${spec.symbol}`);
    const feed = this.#deps.markFeed;
    if (!feed) return fail(i, spec, resolved.id, MARK_UNAVAILABLE, `no mark feed for ${spec.symbol}`);
    let mark: Awaited<ReturnType<MarkFeed['read']>>;
    try {
      mark = await feed.read(spec.symbol);
    } catch {
      return fail(i, spec, resolved.id, MARK_UNAVAILABLE, `no mark feed for ${spec.symbol}`);
    }
    if (mark === null || mark.symbol !== spec.symbol) {
      return fail(i, spec, resolved.id, MARK_UNAVAILABLE, `no mark feed for ${spec.symbol}`);
    }
    const frame = markFrame(mark);
    if (frame === null) return fail(i, spec, resolved.id, MARK_UNAVAILABLE, `no mark feed for ${spec.symbol}`);
    if (markIsStale(mark.observedAt, this.#clock(), limit)) {
      return ok(i, spec, resolved.id, spec.symbol, 'stale');
    }
    this.#socket.send(JSON.stringify(frame));
    return ok(i, spec, resolved.id, spec.symbol);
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
      case 'prices':
        return this.#deps.prices.attach(sink);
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
      case 'prices':
        return outcomeResult(i, spec, marketId, this.#deps.prices.resync(entry.sink));
      case 'trades':
        return fail(i, spec, marketId, 'unsupported', 'trades are a tape of independent prints; there is nothing to resync');
      case 'futures.mark':
        return fail(i, spec, marketId, 'unsupported', 'a mark is one observation; there is nothing to resync');
    }
  }

  #sinkFor(key: string, spec: ChannelSpec, marketId: string | null): DepthSink {
    const head =
      `{"ch":${JSON.stringify(spec.ch)}` +
      (marketId === null ? '' : `,"market":${JSON.stringify(marketId)}`) +
      (spec.ch === 'candles' ? `,"interval":${JSON.stringify(spec.interval)}` : '');
    const socket = this.#socket;
    return {
      get bufferedBytes() {
        return socket.bufferedBytes;
      },
      send: (frame: string) => {
        if (this.#closed) return;
        socket.send(`${head},"data":${frame}}`);
      },
      close: (code: number, reason: string) => this.#onChannelClosed(key, spec, marketId, code, reason),
    };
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
