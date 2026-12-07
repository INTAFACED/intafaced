/**
 * THE PUBLIC MARKET STREAM: each viewed market's book, trades and candles from one WebSocket to the venue,
 * so a market open on any number of desks costs the server's one IP no REST weight.
 *
 * Read by REST, every desk-viewed market cost the box about 150 to 300 weight a minute (`l2Book` every 2 s,
 * `candleSnapshot` and `recentTrades` every 15 s), so five desks on five markets spent 1,330 of the 1,200 a minute the
 * venue allows one IP (beta 60871f0, 28 Nov 2026 03:28 UTC). A subscription is weighed by no REST read.
 *
 * `answer` is asked first for every shared read. It answers only what a live subscription holds and returns undefined
 * otherwise, and the caller then reads over REST as before. Asking is what subscribes. Answers have the REST shapes,
 * checked live on the test network on 28 Nov 2026:
 * - `l2Book {coin}`: the subscription's own snapshot, sent on subscribing and every few seconds after. Kept while the
 *   newest is under `BOOK_FRESH_MS` old.
 * - `recentTrades {coin}`: the subscription sends the market's last 30 trades on subscribing and each new trade after.
 *   Answered newest first, at most `REST_TRADES`, as the REST read is.
 * - `candleSnapshot {req: {coin, interval, startTime, endTime}}`: a candle subscription sends only the candle a trade
 *   changes, so the history comes from one REST answer (`seed`) read after the subscription went live. Every push after
 *   that keeps the series whole; a request reaching before the seeded start reads REST again and seeds the longer one.
 *   The first read waits for the subscription (`untilLive`), so it is the one that seeds.
 * - `metaAndAssetCtxs {dex}`: every perpetual's mark, oracle, funding and volumes, the same for every desk. The
 *   subscription (`assetCtxs`) sends a DEX's contexts every 5 to 16 s, in its listing's order, but not the listing: that
 *   comes from the REST answer (`seed`), read again every `LISTING_FRESH_MS` and whenever the two differ in length.
 *
 * The first read of a market's trades also waits, for the trades sent on subscribing, and then needs no REST read.
 *
 * `watchBook` and `watchTrades` push a market's book and trades as they come, for as long as a watcher stays; a watched
 * subscription is never idle, and is subscribed again on reconnect.
 *
 * The socket is pinged every `PING_MS` (the venue closes a connection that sent nothing for a minute). A socket that
 * closes, errs or has answered nothing for `SILENT_MS` drops everything it held, so a read after it goes to REST until
 * a new subscription is live again. A subscription nobody asked for in `IDLE_MS` is dropped; a candle series of
 * `KEPT_INTERVALS` in `KEPT_IDLE_MS`.
 */
import { messageOf, type Json } from './core.js';

/** What the stream needs of a WebSocket: the platform's own (`globalThis.WebSocket`) fits. */
export interface MarketStreamSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface BookStreamEvent {
  readonly payload: { [key: string]: Json };
  readonly timeMs: number;
  /** True on the first book delivered after a socket drop or reconnect. */
  readonly afterDrop: boolean;
}

export interface BookStreamWatcher {
  readonly onBook: (event: BookStreamEvent) => void;
  readonly onRefusal: (detail: string) => void;
}

export interface TradesStreamWatcher {
  /** New trades as the venue sends them (its `trades` rows), oldest first; an empty list once the subscription is live. */
  readonly onTrades: (trades: readonly { readonly [key: string]: Json }[]) => void;
  readonly onRefusal: (detail: string) => void;
}

/** The subscriptions a watcher can hold open. */
type WatchedType = 'l2Book' | 'trades';

export interface MarketStreamOptions {
  /** The venue's WebSocket address (`wss://api.hyperliquid-testnet.xyz/ws`). */
  readonly url: string;
  readonly connect?: (url: string) => MarketStreamSocket;
  readonly clock?: () => Date;
  /** Runs `tick` every `PING_MS`; tests drive it by hand. Defaults to an unref'd interval. */
  readonly every?: (ms: number, tick: () => void) => () => void;
  /** Runs `run` once after `ms` (reconnect after a socket drop); tests drive it by hand. Defaults to an unref'd timer. */
  readonly after?: (ms: number, run: () => void) => () => void;
  /** Delay before reconnecting a dropped socket while a book watch is active. Defaults to `RECONNECT_MS`. */
  readonly reconnectMs?: number;
  readonly warn?: (message: string) => void;
}

/** The newest book snapshot is used while it is younger than this; the venue sends one every ~3 s. */
export const BOOK_FRESH_MS = 10_000;
/** A DEX's contexts are used while they are younger than this; the venue sends them every 5 to 16 s (live, 4 Dec 2026). */
export const CTXS_FRESH_MS = 30_000;
/** How long a DEX's listing from a REST `metaAndAssetCtxs` is put beside the contexts the stream sends. */
export const LISTING_FRESH_MS = 300_000;
/** How many trades the REST `recentTrades` read answers (live, 28 Nov 2026). */
export const REST_TRADES = 10;
export const PING_MS = 15_000;
/** A socket that has answered nothing (not even a pong) for this long is treated as gone. */
export const SILENT_MS = 40_000;
/** A subscription nobody asked for in this long is dropped. */
export const IDLE_MS = 120_000;
/**
 * The candle series kept subscribed for a day after the last ask. Each costs one REST read of 20 or more to seed again and
 * few pushes to keep, and every tester's desk and market list asks for the same ones: dropped after `IDLE_MS`, each new
 * pair of testers paid about 280 weight to read them again (beta, 3 Dec 2026 22:03 UTC).
 */
const KEPT_INTERVALS: ReadonlySet<string> = new Set(['15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M']);
export const KEPT_IDLE_MS = 86_400_000;
/** How long a candle read waits for its new subscription to be confirmed (live: 0.1 s, or 0.4 s with the socket to open). */
export const LIVE_WAIT_MS = 1_000;
/** At most this many subscriptions at once (the venue allows 1,000 per IP); past it, reads go to REST. */
const MAX_SUBSCRIPTIONS = 200;
/** After a socket closes, a new one is opened no sooner than this. */
const RECONNECT_MS = 5_000;
/** A seeded candle series holds at most this many candles. */
const MAX_CANDLES = 5_000;

type Candle = { readonly [key: string]: Json };

interface Subscription {
  readonly key: string;
  readonly subscription: { readonly type: string; readonly coin?: string; readonly interval?: string; readonly dex?: string };
  /** When the venue confirmed it; null until then. */
  liveSinceMs: number | null;
  askedMs: number;
  /** When it was first asked of the venue: a candle read waits for it only `LIVE_WAIT_MS` from here. */
  readonly subscribedMs: number;
  /** True when a REST caller asked `answer()` for this subscription (not push-only). */
  fromAnswer: boolean;
  book: { text: string; atMs: number } | null;
  /** Newest first, by trade id. */
  trades: Candle[] | null;
  /** By open time; `coveredFromMs` is the earliest open time the series is whole from, null until seeded. */
  candles: Map<number, Candle>;
  coveredFromMs: number | null;
  /** A DEX's contexts as the stream last sent them, and its listing as REST last answered it. */
  ctxs: Part | null;
  listing: Part | null;
}

/** One half of a `metaAndAssetCtxs` answer: its JSON text, and how many perpetuals it names. */
interface Part {
  readonly text: string;
  readonly count: number;
  readonly atMs: number;
}

const isObj = (v: unknown): v is { [key: string]: Json } => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The subscription a REST read can be answered from, by its key, or null when it is no read the stream serves. */
interface Asked {
  readonly key: string;
  readonly sub: Subscription['subscription'];
  /** A candle read's window, by open time. */
  readonly window?: { readonly startTime: number; readonly endTime: number };
}

function subscriptionOf(body: Record<string, Json>): Asked | null {
  const keys = Object.keys(body).sort().join(',');
  if ((body.type === 'l2Book' || body.type === 'recentTrades') && keys === 'coin,type' && typeof body.coin === 'string') {
    const type = body.type === 'l2Book' ? 'l2Book' : 'trades';
    return { key: `${type}:${body.coin}`, sub: { type, coin: body.coin } };
  }
  if (body.type === 'metaAndAssetCtxs' && (keys === 'type' || (keys === 'dex,type' && typeof body.dex === 'string'))) {
    const dex = typeof body.dex === 'string' ? body.dex : '';
    return { key: `assetCtxs:${dex}`, sub: { type: 'assetCtxs', dex } };
  }
  if (body.type === 'candleSnapshot' && keys === 'req,type' && isObj(body.req)) {
    const { coin, interval, startTime, endTime } = body.req;
    if (typeof coin !== 'string' || typeof interval !== 'string' || typeof startTime !== 'number' || typeof endTime !== 'number')
      return null;
    return { key: `candle:${coin}:${interval}`, sub: { type: 'candle', coin, interval }, window: { startTime, endTime } };
  }
  return null;
}

function keyOfSubscription(s: unknown): string | null {
  if (!isObj(s) || typeof s.type !== 'string') return null;
  if (s.type === 'assetCtxs') return `assetCtxs:${typeof s.dex === 'string' ? s.dex : ''}`;
  if (typeof s.coin !== 'string') return null;
  if (s.type === 'l2Book' || s.type === 'trades') return `${s.type}:${s.coin}`;
  if (s.type === 'candle' && typeof s.interval === 'string') return `candle:${s.coin}:${s.interval}`;
  return null;
}

/** The listing half of a REST `metaAndAssetCtxs` answer, or null when it can't be read as one. */
function listingOf(text: string, atMs: number): Part | null {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    return null;
  }
  const meta: unknown = Array.isArray(answer) ? answer[0] : null;
  return isObj(meta) && Array.isArray(meta.universe) ? { text: JSON.stringify(meta), count: meta.universe.length, atMs } : null;
}

export class HyperliquidMarketStream {
  private readonly url: string;
  private readonly connect: (url: string) => MarketStreamSocket;
  private readonly clock: () => Date;
  private readonly every: (ms: number, tick: () => void) => () => void;
  private readonly after: (ms: number, run: () => void) => () => void;
  private readonly reconnectMs: number;
  private readonly warn: (message: string) => void;
  private socket: { ws: MarketStreamSocket; open: boolean; heardMs: number } | null = null;
  private stopTicks: (() => void) | null = null;
  private stopReconnect: (() => void) | null = null;
  private closed = false;
  private closedAtMs = Number.NEGATIVE_INFINITY;
  private readonly subs = new Map<string, Subscription>();
  private readonly watchers = {
    l2Book: new Map<string, Set<BookStreamWatcher>>(),
    trades: new Map<string, Set<TradesStreamWatcher>>(),
  };
  private readonly droppedCoins = new Set<string>();
  /** Candle and trades reads waiting for their subscription, by its key (`untilLive`). */
  private readonly waiting = new Map<string, Set<() => void>>();

  constructor(options: MarketStreamOptions) {
    this.url = options.url;
    this.connect = options.connect ?? platformSocket;
    this.clock = options.clock ?? (() => new Date());
    this.every =
      options.every ??
      ((ms, tick) => {
        const timer = setInterval(tick, ms);
        timer.unref?.();
        return () => clearInterval(timer);
      });
    this.after =
      options.after ??
      ((ms, run) => {
        const timer = setTimeout(run, ms);
        timer.unref?.();
        return () => clearTimeout(timer);
      });
    this.reconnectMs = options.reconnectMs ?? RECONNECT_MS;
    this.warn = options.warn ?? ((message) => process.stderr.write(`${message}\n`));
  }

  /** How many subscriptions are live now (for the minute's log line). */
  get live(): number {
    let n = 0;
    for (const s of this.subs.values()) if (s.liveSinceMs !== null) n += 1;
    return n;
  }

  /** The read's answer as the REST read's JSON text when a live subscription holds it; undefined sends it to REST. */
  answer(body: Record<string, Json>): string | undefined {
    const of = subscriptionOf(body);
    if (of === null) return undefined;
    const now = this.now();
    const sub = this.subs.get(of.key) ?? this.subscribe({ key: of.key, subscription: of.sub, fromAnswer: true }, now);
    if (sub === null) return undefined;
    sub.askedMs = now;
    sub.fromAnswer = true;
    if (sub.liveSinceMs === null || !this.socketHealthy(now)) return undefined;
    if (sub.subscription.type === 'l2Book') {
      return sub.book !== null && now - sub.book.atMs < BOOK_FRESH_MS ? sub.book.text : undefined;
    }
    if (sub.subscription.type === 'trades') return sub.trades === null ? undefined : JSON.stringify(sub.trades.slice(0, REST_TRADES));
    if (sub.subscription.type === 'assetCtxs') {
      const { ctxs, listing } = sub;
      if (ctxs === null || listing === null || ctxs.count !== listing.count) return undefined;
      if (now - ctxs.atMs >= CTXS_FRESH_MS || now - listing.atMs >= LISTING_FRESH_MS) return undefined;
      return `[${listing.text},${ctxs.text}]`;
    }
    const req = of.window;
    if (req === undefined || sub.coveredFromMs === null || req.startTime < sub.coveredFromMs) return undefined;
    const rows = [...sub.candles].filter(([t]) => t >= req.startTime && t <= req.endTime);
    rows.sort(([a], [b]) => a - b);
    return JSON.stringify(rows.map(([, candle]) => candle));
  }

  /**
   * For a read `answer` could not serve yet: a candle read resolves once its new subscription is live, so its REST answer
   * seeds the series and the next desk reads nothing; a trades read once the subscription has sent its trades, so `answer`
   * serves it. Null when there is nothing to wait for; never later than `LIVE_WAIT_MS`.
   */
  untilLive(body: Record<string, Json>): Promise<void> | null {
    const of = subscriptionOf(body);
    const sub = of === null ? undefined : this.subs.get(of.key);
    const type = sub?.subscription.type;
    if (!sub || (type !== 'candle' && type !== 'trades')) return null;
    if ((type === 'candle' ? sub.liveSinceMs : sub.trades) !== null || this.now() - sub.subscribedMs >= LIVE_WAIT_MS) return null;
    return new Promise((resolve) => {
      const waiters = this.waiting.get(sub.key) ?? new Set<() => void>();
      this.waiting.set(sub.key, waiters);
      let stop: (() => void) | null = null;
      const done = () => {
        waiters.delete(done);
        stop?.();
        resolve();
      };
      waiters.add(done);
      stop = this.after(LIVE_WAIT_MS, done);
    });
  }

  private release(key: string): void {
    const waiters = this.waiting.get(key);
    this.waiting.delete(key);
    for (const done of Array.from(waiters ?? [])) done();
  }

  /**
   * Push every `l2Book` update for `coin` to `watcher`, and report a dropped or silent socket through `onRefusal`
   * rather than leaving a stale book up. Reconnects while at least one watcher stays attached.
   */
  watchBook(coin: string, watcher: BookStreamWatcher): () => void {
    return this.watchCoin({ type: 'l2Book', coin, watcher, all: this.watchers.l2Book }, (existing, now) => {
      if (existing.liveSinceMs === null || !this.socketHealthy(now) || existing.book === null || now - existing.book.atMs >= BOOK_FRESH_MS)
        return;
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(existing.book.text);
      } catch {
        parsed = null;
      }
      if (isObj(parsed) && typeof parsed.time === 'number' && Number.isSafeInteger(parsed.time) && parsed.time >= 0) {
        watcher.onBook({ payload: parsed, timeMs: parsed.time, afterDrop: false });
      }
    });
  }

  /**
   * Push `coin`'s public trades to `watcher`: the trades the subscription holds now (none: an empty list once the venue
   * confirms it), then each new trade once, oldest first. A dropped or silent socket is told through `onRefusal`, and the
   * watch resubscribes while it stays attached. After a drop, the trades the venue sends on subscribing again are told
   * again: a reader keys prints by their trade id.
   */
  watchTrades(coin: string, watcher: TradesStreamWatcher): () => void {
    return this.watchCoin({ type: 'trades', coin, watcher, all: this.watchers.trades }, (existing, now) => {
      if (existing.liveSinceMs === null || !this.socketHealthy(now) || existing.trades === null) return;
      watcher.onTrades([...existing.trades].reverse());
    });
  }

  private watchCoin<W extends { readonly onRefusal: (detail: string) => void }>(
    spec: { readonly type: WatchedType; readonly coin: string; readonly watcher: W; readonly all: Map<string, Set<W>> },
    replay: (existing: Subscription, now: number) => void,
  ): () => void {
    const { type, coin, watcher, all } = spec;
    if (this.closed) {
      watcher.onRefusal('venue market stream is closed');
      return () => {};
    }
    let set = all.get(coin);
    if (!set) {
      set = new Set();
      all.set(coin, set);
    }
    set.add(watcher);
    const key = `${type}:${coin}`;
    const now = this.now();
    const existing = this.subs.get(key);
    if (!existing) {
      this.makeRoom(now);
      if (this.subs.size >= MAX_SUBSCRIPTIONS) {
        watcher.onRefusal('venue market stream subscription limit reached');
      } else if (this.socket === null && now - this.closedAtMs < this.reconnectMs) {
        if (type === 'l2Book') this.droppedCoins.add(coin);
        watcher.onRefusal('venue market stream is reconnecting');
        this.scheduleReconnect(now);
      } else {
        const sub = this.subscribe({ key, subscription: { type, coin }, fromAnswer: false }, now);
        if (sub === null) {
          if (type === 'l2Book') this.droppedCoins.add(coin);
          watcher.onRefusal('venue market stream could not open');
          this.scheduleReconnect(now);
        }
      }
    } else replay(existing, now);
    return () => {
      const current = all.get(coin);
      if (!current) return;
      current.delete(watcher);
      if (current.size > 0) return;
      all.delete(coin);
      if (type === 'l2Book') this.droppedCoins.delete(coin);
      if (!this.hasAnyWatchers()) {
        this.stopReconnect?.();
        this.stopReconnect = null;
      }
      const sub = this.subs.get(key);
      if (sub && !sub.fromAnswer) {
        this.subs.delete(key);
        if (this.socket?.open) this.send({ method: 'unsubscribe', subscription: sub.subscription });
        if (this.subs.size === 0 && !this.hasAnyWatchers()) {
          this.drop('venue market stream idle', false);
          this.closedAtMs = Number.NEGATIVE_INFINITY;
        }
      }
    };
  }

  /**
   * A candle read's REST answer, begun at `startedMs`, seeds its series once its subscription is live: only an answer
   * begun after the venue confirmed the subscription, so no push between the two is missed. A `metaAndAssetCtxs` answer
   * brings its DEX's listing.
   */
  seed(body: Record<string, Json>, text: string, startedMs: number): void {
    const of = subscriptionOf(body);
    const sub = of === null ? undefined : this.subs.get(of.key);
    if (of === null || !sub) return;
    if (sub.subscription.type === 'assetCtxs') {
      sub.listing = listingOf(text, startedMs);
      return;
    }
    if (of.window === undefined || sub.liveSinceMs === null || startedMs < sub.liveSinceMs || !this.socketHealthy(this.now())) return;
    let rows: unknown;
    try {
      rows = JSON.parse(text);
    } catch {
      return;
    }
    if (!Array.isArray(rows)) return;
    const req = of.window;
    // A window that ends before the current candle is history only: it can't seed the live series.
    if (req.endTime < this.now()) return;
    for (const row of rows) if (isObj(row)) this.keepCandle(sub, row);
    sub.coveredFromMs = sub.coveredFromMs === null ? req.startTime : Math.min(sub.coveredFromMs, req.startTime);
    this.trimCandles(sub);
  }

  /** Closes the socket and drops every subscription. */
  close(): void {
    this.closed = true;
    this.stopReconnect?.();
    this.stopReconnect = null;
    this.drop('venue market stream closed', true);
  }

  private now(): number {
    return this.clock().getTime();
  }

  private hasWatchers(type: WatchedType, coin: string): boolean {
    const set = this.watchers[type].get(coin);
    return set !== undefined && set.size > 0;
  }

  private hasAnyWatchers(): boolean {
    return this.watchers.l2Book.size > 0 || this.watchers.trades.size > 0;
  }

  private socketHealthy(now: number): boolean {
    return this.socket !== null && this.socket.open && now - this.socket.heardMs < SILENT_MS;
  }

  private scheduleReconnect(now: number): void {
    if (this.closed || this.stopReconnect !== null || this.socket !== null || !this.hasAnyWatchers()) return;
    const wait = Math.max(0, this.reconnectMs - (now - this.closedAtMs));
    this.stopReconnect = this.after(wait, () => {
      this.stopReconnect = null;
      if (this.closed || this.socket !== null || !this.hasAnyWatchers()) return;
      const at = this.now();
      this.open(at);
      if (this.socket === null) this.scheduleReconnect(at);
    });
  }

  private subscribe(
    spec: { readonly key: string; readonly subscription: Subscription['subscription']; readonly fromAnswer: boolean },
    now: number,
  ): Subscription | null {
    const { key, subscription, fromAnswer } = spec;
    this.makeRoom(now);
    if (this.subs.size >= MAX_SUBSCRIPTIONS) return null;
    if (this.socket === null) {
      if (now - this.closedAtMs < this.reconnectMs) return null;
      this.open(now);
      if (this.socket === null) return null;
    }
    const sub: Subscription = {
      key,
      subscription,
      liveSinceMs: null,
      askedMs: now,
      subscribedMs: now,
      fromAnswer,
      book: null,
      trades: null,
      candles: new Map(),
      coveredFromMs: null,
      ctxs: null,
      listing: null,
    };
    this.subs.set(key, sub);
    if (this.socket.open) this.send({ method: 'subscribe', subscription });
    return sub;
  }

  private open(now: number): void {
    this.stopReconnect?.();
    this.stopReconnect = null;
    let ws: MarketStreamSocket;
    try {
      ws = this.connect(this.url);
    } catch (error) {
      this.closedAtMs = now;
      const reason = `venue market stream: could not open ${this.url}: ${messageOf(error)}`;
      this.warn(reason);
      this.notifyAllWatchers(reason);
      return;
    }
    const socket = { ws, open: false, heardMs: now };
    this.socket = socket;
    ws.onopen = () => {
      if (this.socket !== socket) return;
      socket.open = true;
      const openedAt = this.now();
      socket.heardMs = openedAt;
      for (const [type, coin] of this.watchedCoins()) {
        const key = `${type}:${coin}`;
        if (!this.subs.has(key) && this.subs.size < MAX_SUBSCRIPTIONS) {
          this.subs.set(key, {
            key,
            subscription: { type, coin },
            liveSinceMs: null,
            askedMs: openedAt,
            subscribedMs: openedAt,
            fromAnswer: false,
            book: null,
            trades: null,
            candles: new Map(),
            coveredFromMs: null,
            ctxs: null,
            listing: null,
          });
        }
      }
      for (const sub of this.subs.values()) this.send({ method: 'subscribe', subscription: sub.subscription });
    };
    ws.onmessage = (event) => {
      if (this.socket !== socket) return;
      socket.heardMs = this.now();
      this.onMessage(event.data);
    };
    ws.onclose = () => {
      if (this.socket === socket) this.drop('venue market stream socket closed', true);
    };
    ws.onerror = () => {
      if (this.socket === socket) this.drop('venue market stream socket error', true);
    };
    this.stopTicks = this.every(PING_MS, () => this.tick());
  }

  private tick(): void {
    const now = this.now();
    if (this.socket === null) return;
    if (this.socket.open && now - this.socket.heardMs >= SILENT_MS) {
      const reason = 'venue market stream: the venue answered nothing for 40 s; reads go to REST until it is back';
      this.warn(reason);
      this.drop(reason, true);
      return;
    }
    for (const sub of this.subs.values()) {
      const kept = KEPT_INTERVALS.has(sub.subscription.interval ?? '');
      if (this.idle(sub, now, kept ? KEPT_IDLE_MS : IDLE_MS)) this.unsubscribe(sub);
    }
    if (this.subs.size === 0 && !this.hasAnyWatchers()) {
      this.drop('venue market stream idle', false);
      this.closedAtMs = Number.NEGATIVE_INFINITY;
      return;
    }
    if (this.socket.open) this.send({ method: 'ping' });
  }

  /** Every (type, coin) a watcher holds open. */
  private *watchedCoins(): Generator<[WatchedType, string]> {
    for (const coin of this.watchers.l2Book.keys()) yield ['l2Book', coin];
    for (const coin of this.watchers.trades.keys()) yield ['trades', coin];
  }

  /** Nobody asked for it in `forMs`, and no watcher holds it. */
  private idle(sub: Subscription, now: number, forMs: number): boolean {
    const { type, coin } = sub.subscription;
    if ((type === 'l2Book' || type === 'trades') && coin !== undefined && this.hasWatchers(type, coin)) return false;
    return now - sub.askedMs >= forMs;
  }

  private unsubscribe(sub: Subscription): void {
    this.subs.delete(sub.key);
    if (this.socket?.open) this.send({ method: 'unsubscribe', subscription: sub.subscription });
  }

  /** At the cap, a new subscription takes the place of the one idle longest: a kept series never shuts out a market on screen. */
  private makeRoom(now: number): void {
    if (this.subs.size < MAX_SUBSCRIPTIONS) return;
    const [oldest] = [...this.subs.values()].filter((s) => this.idle(s, now, IDLE_MS)).sort((a, b) => a.askedMs - b.askedMs);
    if (oldest) this.unsubscribe(oldest);
  }

  private notifyAllWatchers(reason: string): void {
    for (const [coin, watchers] of this.watchers.l2Book) {
      this.droppedCoins.add(coin);
      for (const watcher of Array.from(watchers)) watcher.onRefusal(reason);
    }
    for (const watchers of this.watchers.trades.values()) for (const watcher of Array.from(watchers)) watcher.onRefusal(reason);
  }

  private drop(reason = 'venue market stream dropped', notify = true): void {
    const socket = this.socket;
    this.socket = null;
    this.subs.clear();
    for (const key of Array.from(this.waiting.keys())) this.release(key);
    this.stopTicks?.();
    this.stopTicks = null;
    this.closedAtMs = this.now();
    if (socket !== null) {
      socket.ws.onopen = socket.ws.onmessage = socket.ws.onclose = socket.ws.onerror = null;
      try {
        socket.ws.close();
      } catch {
        // already closed
      }
    }
    if (notify) this.notifyAllWatchers(reason);
    if (!this.closed && this.hasAnyWatchers()) this.scheduleReconnect(this.closedAtMs);
  }

  private send(message: { [key: string]: Json | Subscription['subscription'] }): void {
    try {
      this.socket?.ws.send(JSON.stringify(message));
    } catch {
      this.drop('venue market stream send failed', true);
    }
  }

  private onMessage(data: unknown): void {
    let message: unknown;
    try {
      message = JSON.parse(typeof data === 'string' ? data : String(data));
    } catch {
      return;
    }
    if (!isObj(message) || typeof message.channel !== 'string') return;
    const now = this.now();
    const payload = message.data;
    switch (message.channel) {
      case 'subscriptionResponse': {
        if (!isObj(payload) || payload.method !== 'subscribe') return;
        const key = keyOfSubscription(payload.subscription);
        const sub = key === null ? undefined : this.subs.get(key);
        if (sub && sub.liveSinceMs === null) {
          sub.liveSinceMs = now;
          if (sub.subscription.type === 'candle') this.release(sub.key);
          const coin = sub.subscription.coin;
          if (sub.subscription.type === 'trades' && coin !== undefined)
            for (const watcher of Array.from(this.watchers.trades.get(coin) ?? [])) watcher.onTrades([]);
        }
        return;
      }
      case 'l2Book': {
        if (!isObj(payload) || typeof payload.coin !== 'string' || !Array.isArray(payload.levels)) return;
        const sub = this.subs.get(`l2Book:${payload.coin}`);
        if (sub?.liveSinceMs == null) return;
        const watchers = this.watchers.l2Book.get(payload.coin);
        if (typeof payload.time !== 'number' || !Number.isSafeInteger(payload.time) || payload.time < 0) {
          sub.book = null;
          if (watchers) {
            this.droppedCoins.add(payload.coin);
            for (const watcher of Array.from(watchers)) watcher.onRefusal('venue l2Book carries no integer time');
          }
          return;
        }
        sub.book = { text: JSON.stringify(payload), atMs: now };
        if (watchers && watchers.size > 0) {
          const afterDrop = this.droppedCoins.delete(payload.coin);
          for (const watcher of Array.from(watchers)) watcher.onBook({ payload, timeMs: payload.time, afterDrop });
        }
        return;
      }
      case 'trades': {
        if (!Array.isArray(payload) || payload.length === 0) return;
        const first = payload[0];
        if (!isObj(first) || typeof first.coin !== 'string') return;
        const sub = this.subs.get(`trades:${first.coin}`);
        if (sub?.liveSinceMs == null) return;
        const seen = new Set((sub.trades ?? []).map((t) => String(t.tid)));
        // The venue sends trades oldest first and answers the REST read newest first: reversed, trades of one moment
        // keep the REST read's order through the (stable) sort.
        const fresh = payload.filter((t): t is Candle => isObj(t) && !seen.has(String(t.tid))).reverse();
        const all = [...fresh, ...(sub.trades ?? [])];
        all.sort((a, b) => Number(b.time) - Number(a.time));
        sub.trades = all.slice(0, Math.max(REST_TRADES, 30));
        this.release(sub.key);
        const watchers = this.watchers.trades.get(first.coin);
        if (watchers && fresh.length > 0) {
          const oldestFirst = [...fresh].reverse();
          for (const watcher of Array.from(watchers)) watcher.onTrades(oldestFirst);
        }
        return;
      }
      case 'assetCtxs': {
        if (!isObj(payload) || !Array.isArray(payload.ctxs)) return;
        const sub = this.subs.get(`assetCtxs:${typeof payload.dex === 'string' ? payload.dex : ''}`);
        if (sub?.liveSinceMs == null) return;
        sub.ctxs = { text: JSON.stringify(payload.ctxs), count: payload.ctxs.length, atMs: now };
        return;
      }
      case 'candle': {
        if (!isObj(payload) || typeof payload.s !== 'string' || typeof payload.i !== 'string' || typeof payload.t !== 'number') return;
        const sub = this.subs.get(`candle:${payload.s}:${payload.i}`);
        if (sub?.liveSinceMs == null) return;
        this.keepCandle(sub, payload);
        this.trimCandles(sub);
        return;
      }
      default:
        return;
    }
  }

  /** One candle by its open time; of two for the same candle, the one more trades went into is the later. */
  private keepCandle(sub: Subscription, row: Candle): void {
    if (typeof row.t !== 'number') return;
    const had = sub.candles.get(row.t);
    if (had && Number(had.n) > Number(row.n)) return;
    sub.candles.set(row.t, row);
  }

  private trimCandles(sub: Subscription): void {
    for (const t of sub.candles.keys()) if (sub.coveredFromMs !== null && t < sub.coveredFromMs) sub.candles.delete(t);
    if (sub.candles.size <= MAX_CANDLES) return;
    const oldest = [...sub.candles.keys()].sort((a, b) => b - a)[MAX_CANDLES - 1] ?? Number.NEGATIVE_INFINITY;
    for (const t of sub.candles.keys()) if (t < oldest) sub.candles.delete(t);
    // Whole from the oldest kept only if it was whole before; pushes alone never make a series whole.
    if (sub.coveredFromMs !== null) sub.coveredFromMs = oldest;
  }
}

/** The platform's own WebSocket (`globalThis.WebSocket`) as the stream's socket. */
function platformSocket(url: string): MarketStreamSocket {
  const ws = new globalThis.WebSocket(url);
  const socket: MarketStreamSocket = {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data });
  ws.onclose = () => socket.onclose?.();
  ws.onerror = () => socket.onerror?.();
  return socket;
}
