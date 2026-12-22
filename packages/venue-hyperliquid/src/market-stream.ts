import {
  accountKey,
  accountSubscriptionKey,
  isObj,
  type AccountFeed,
  type AccountSubscription,
  type AskedAccount,
} from './account-feed.js';
import { messageOf, type Json } from './core.js';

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
  readonly afterDrop: boolean;
}

export interface BookStreamWatcher {
  readonly onBook: (event: BookStreamEvent) => void;
  readonly onRefusal: (detail: string) => void;
}

export interface TradesStreamWatcher {
  readonly onTrades: (trades: readonly { readonly [key: string]: Json }[]) => void;
  readonly onRefusal: (detail: string) => void;
}

export interface CoinPrices {
  readonly mark: string | null;
  readonly mid: string | null;
}

export interface PricesStreamWatcher {
  readonly onPrices: (prices: ReadonlyMap<string, CoinPrices>, whole: boolean) => void;
  readonly onRefusal: (detail: string) => void;
}

type WatchedType = 'l2Book' | 'trades' | 'fastAssetCtxs';
const EVERY_COIN = '*';

export interface MarketStreamOptions {
  readonly url: string;
  readonly connect?: (url: string) => MarketStreamSocket;
  readonly clock?: () => Date;
  readonly every?: (ms: number, tick: () => void) => () => void;
  readonly after?: (ms: number, run: () => void) => () => void;
  readonly reconnectMs?: number;
  readonly warn?: (message: string) => void;
  readonly account?: AccountFeed;
  readonly inflate?: (base64: string) => string;
}

export const BOOK_FRESH_MS = 10_000;
export const CTXS_FRESH_MS = 30_000;
export const LISTING_FRESH_MS = 300_000;
export const REST_TRADES = 10;
export const PING_MS = 15_000;
export const SILENT_MS = 40_000;
export const IDLE_MS = 120_000;
const KEPT_INTERVALS: ReadonlySet<string> = new Set(['15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M']);
export const KEPT_IDLE_MS = 86_400_000;
export const LIVE_WAIT_MS = 1_000;
const MAX_SUBSCRIPTIONS = 200;
const RECONNECT_MS = 5_000;
const RECONNECT_MAX_MS = 300_000;
const MAX_CANDLES = 5_000;

type Candle = { readonly [key: string]: Json };

interface Subscription {
  readonly key: string;
  readonly subscription:
    | { readonly type: string; readonly coin?: string; readonly interval?: string; readonly dex?: string }
    | (AccountSubscription & { readonly coin?: undefined; readonly interval?: undefined });
  liveSinceMs: number | null;
  askedMs: number;
  readonly subscribedMs: number;
  fromAnswer: boolean;
  book: { text: string; atMs: number } | null;
  trades: Candle[] | null;
  prices: Map<string, CoinPrices> | null;
  candles: Map<number, Candle>;
  coveredFromMs: number | null;
  ctxs: Part | null;
  listing: Part | null;
}

interface Part {
  readonly text: string;
  readonly count: number;
  readonly atMs: number;
}

interface Asked {
  readonly key: string;
  readonly sub: Subscription['subscription'];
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
  if (s.type === 'fastAssetCtxs') return `fastAssetCtxs:${EVERY_COIN}`;
  if (typeof s.coin !== 'string') return null;
  if (s.type === 'l2Book' || s.type === 'trades') return `${s.type}:${s.coin}`;
  if (s.type === 'candle' && typeof s.interval === 'string') return `candle:${s.coin}:${s.interval}`;
  return null;
}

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

const priceOr = (value: unknown, had: string | null): string | null =>
  value === undefined ? had : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? value : null;

function mergePrices(kept: Map<string, CoinPrices>, pushed: Record<string, unknown>): Map<string, CoinPrices> {
  const changed = new Map<string, CoinPrices>();
  for (const [coin, row] of Object.entries(pushed)) {
    if (!isObj(row)) continue;
    const had = kept.get(coin) ?? { mark: null, mid: null };
    const next = { mark: priceOr(row.markPx, had.mark), mid: priceOr(row.midPx, had.mid) };
    if (next.mark === had.mark && next.mid === had.mid) continue;
    kept.set(coin, next);
    changed.set(coin, next);
  }
  return changed;
}

export class HyperliquidMarketStream {
  private readonly url: string;
  private readonly connect: (url: string) => MarketStreamSocket;
  private readonly clock: () => Date;
  private readonly every: (ms: number, tick: () => void) => () => void;
  private readonly after: (ms: number, run: () => void) => () => void;
  private readonly reconnectMs: number;
  private readonly warn: (message: string) => void;
  private readonly account: AccountFeed | null;
  private readonly inflate: ((base64: string) => string) | null;
  private neverOpened = 0;
  private socket: { ws: MarketStreamSocket; open: boolean; heardMs: number } | null = null;
  private stopTicks: (() => void) | null = null;
  private stopReconnect: (() => void) | null = null;
  private closed = false;
  private closedAtMs = Number.NEGATIVE_INFINITY;
  private readonly subs = new Map<string, Subscription>();
  private readonly watchers = {
    l2Book: new Map<string, Set<BookStreamWatcher>>(),
    trades: new Map<string, Set<TradesStreamWatcher>>(),
    fastAssetCtxs: new Map<string, Set<PricesStreamWatcher>>(),
  };
  private readonly droppedCoins = new Set<string>();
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
    this.account = options.account ?? null;
    this.inflate = options.inflate ?? null;
  }

  get live(): number {
    let n = 0;
    for (const s of this.subs.values()) if (s.liveSinceMs !== null) n += 1;
    return n;
  }

  answer(body: Record<string, Json>): string | undefined {
    if (this.account !== null) {
      const asked = this.account.asked(body);
      return asked !== null && this.accountLiveSince(asked) !== null ? this.account.answer(asked, this.now()) : undefined;
    }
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

  private accountLiveSince({ needs }: AskedAccount): number | null {
    const now = this.now();
    let since: number | null = 0;
    for (const subscription of needs) {
      const key = accountKey(subscription);
      const sub = this.subs.get(key) ?? this.subscribe({ key, subscription, fromAnswer: true }, now);
      if (sub === null) return null;
      sub.askedMs = now;
      since = since === null || sub.liveSinceMs === null ? null : Math.max(since, sub.liveSinceMs);
    }
    return this.socketHealthy(now) ? since : null;
  }

  forgetAccount(user: string): void {
    this.account?.forget(user);
  }

  untilLive(body: Record<string, Json>): Promise<void> | null {
    if (this.account !== null) return null;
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

  watchTrades(coin: string, watcher: TradesStreamWatcher): () => void {
    return this.watchCoin({ type: 'trades', coin, watcher, all: this.watchers.trades }, (existing, now) => {
      if (existing.liveSinceMs === null || !this.socketHealthy(now) || existing.trades === null) return;
      watcher.onTrades([...existing.trades].reverse());
    });
  }

  watchPrices(watcher: PricesStreamWatcher): () => void {
    if (this.inflate === null) {
      watcher.onRefusal('venue market stream cannot read compressed prices here');
      return () => {};
    }
    return this.watchCoin({ type: 'fastAssetCtxs', coin: EVERY_COIN, watcher, all: this.watchers.fastAssetCtxs }, (existing, now) => {
      if (existing.liveSinceMs === null || !this.socketHealthy(now) || existing.prices === null) return;
      watcher.onPrices(existing.prices, true);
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
        const sub = this.subscribe({ key, subscription: watchedSubscription(type, coin), fromAnswer: false }, now);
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

  seed(body: Record<string, Json>, text: string, startedMs: number): void {
    if (this.account !== null) {
      const asked = this.account.asked(body);
      if (asked === null) return;
      const since = this.accountLiveSince(asked);
      this.account.seed(asked, text, since !== null && startedMs >= since);
      return;
    }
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
    if (req.endTime < this.now()) return;
    for (const row of rows) if (isObj(row)) this.keepCandle(sub, row);
    sub.coveredFromMs = sub.coveredFromMs === null ? req.startTime : Math.min(sub.coveredFromMs, req.startTime);
    this.trimCandles(sub);
  }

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
    return Object.values(this.watchers).some((watched) => watched.size > 0);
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
      if (now - this.closedAtMs < Math.min(this.reconnectMs * 2 ** this.neverOpened, RECONNECT_MAX_MS)) return null;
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
      prices: null,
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
    if (this.account !== null) this.neverOpened += 1;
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
      this.neverOpened = 0;
      const openedAt = this.now();
      socket.heardMs = openedAt;
      for (const [type, coin] of this.watchedCoins()) {
        const key = `${type}:${coin}`;
        if (!this.subs.has(key) && this.subs.size < MAX_SUBSCRIPTIONS) {
          this.subs.set(key, {
            key,
            subscription: watchedSubscription(type, coin),
            liveSinceMs: null,
            askedMs: openedAt,
            subscribedMs: openedAt,
            fromAnswer: false,
            book: null,
            trades: null,
            prices: null,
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

  private *watchedCoins(): Generator<[WatchedType, string]> {
    for (const coin of this.watchers.l2Book.keys()) yield ['l2Book', coin];
    for (const coin of this.watchers.trades.keys()) yield ['trades', coin];
    for (const coin of this.watchers.fastAssetCtxs.keys()) yield ['fastAssetCtxs', coin];
  }

  private idle(sub: Subscription, now: number, forMs: number): boolean {
    const { type, coin } = sub.subscription;
    if (type === 'fastAssetCtxs' && this.hasWatchers(type, EVERY_COIN)) return false;
    if ((type === 'l2Book' || type === 'trades') && coin !== undefined && this.hasWatchers(type, coin)) return false;
    return now - sub.askedMs >= forMs;
  }

  private unsubscribe(sub: Subscription): void {
    this.subs.delete(sub.key);
    this.account?.release(sub.key);
    if (this.socket?.open) this.send({ method: 'unsubscribe', subscription: sub.subscription });
  }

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
    this.refusePrices(reason);
  }

  private refusePrices(reason: string): void {
    for (const watcher of Array.from(this.watchers.fastAssetCtxs.get(EVERY_COIN) ?? [])) watcher.onRefusal(reason);
  }

  private hearPrices(payload: unknown): void {
    const sub = this.subs.get(`fastAssetCtxs:${EVERY_COIN}`);
    if (sub?.liveSinceMs == null || this.inflate === null) return;
    let pushed: unknown = null;
    try {
      pushed = JSON.parse(this.inflate(String(payload)));
    } catch (error) {
      this.warn(`venue market stream: unreadable prices: ${messageOf(error)}`);
    }
    if (!isObj(pushed)) {
      sub.prices = null;
      sub.liveSinceMs = null;
      this.refusePrices('venue prices could not be read');
      this.send({ method: 'unsubscribe', subscription: sub.subscription });
      this.after(this.reconnectMs, () => {
        if (this.subs.get(sub.key) === sub && this.socket?.open) this.send({ method: 'subscribe', subscription: sub.subscription });
      });
      return;
    }
    const whole = sub.prices === null;
    sub.prices ??= new Map();
    const changed = mergePrices(sub.prices, pushed);
    if (!whole && changed.size === 0) return;
    for (const watcher of Array.from(this.watchers.fastAssetCtxs.get(EVERY_COIN) ?? []))
      watcher.onPrices(whole ? sub.prices : changed, whole);
  }

  private drop(reason = 'venue market stream dropped', notify = true): void {
    const socket = this.socket;
    this.socket = null;
    this.subs.clear();
    this.account?.drop();
    for (const key of Array.from(this.waiting.keys())) this.release(key);
    this.stopTicks?.();
    this.stopTicks = null;
    this.closedAtMs = this.now();
    if (socket !== null) {
      socket.ws.onopen = socket.ws.onmessage = socket.ws.onclose = socket.ws.onerror = null;
      try {
        socket.ws.close();
      } catch {}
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
        const key = keyOfSubscription(payload.subscription) ?? accountSubscriptionKey(payload.subscription);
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
      case 'fastAssetCtxs':
        return this.hearPrices(payload);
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
        this.account?.hear(message.channel, payload, now);
    }
  }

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
    if (sub.coveredFromMs !== null) sub.coveredFromMs = oldest;
  }
}

const watchedSubscription = (type: WatchedType, coin: string) => (type === 'fastAssetCtxs' ? { type } : { type, coin });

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
