import {
  accountKey,
  accountSubscriptionKey,
  isObj,
  type AccountFeed,
  type AccountSubscription,
  type AskedAccount,
} from './account-feed.js';
import { messageOf, type Json } from './core.js';
import { l2BookAnswer, l2Changed, l2Message, type L2Book, type L2Message } from './l2-book.js';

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

export interface MarksStreamWatcher {
  readonly onMarks: (marks: ReadonlyMap<string, string>, whole: boolean) => void;
  readonly onRefusal: (detail: string) => void;
}

type WatchedType = 'l2' | 'trades' | 'fastAssetCtxs';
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
  readonly onAccountLive?: (user: string, live: boolean) => void;
  readonly unpack?: (base64: string) => string;
}

export const BOOK_FRESH_MS = 2_000;
export const BOOK_QUIET_MS = 10_000;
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
    | {
        readonly type: string;
        readonly coin?: string;
        readonly c?: string;
        readonly interval?: string;
        readonly dex?: string;
      }
    | (AccountSubscription & { readonly c?: undefined; readonly interval?: undefined });
  liveSinceMs: number | null;
  askedMs: number;
  subscribedMs: number;
  fromAnswer: boolean;
  book: { held: L2Book; answer: { [key: string]: Json }; text: string; atMs: number } | null;
  trades: Candle[] | null;
  marks: Map<string, string> | null;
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

/** External: `l2` names its market `c`, `fastAssetCtxs` names none; every other stream names it `coin`. */
const wire = (type: WatchedType, coin: string): Subscription['subscription'] =>
  type === 'l2' ? { type, c: coin } : type === 'fastAssetCtxs' ? { type } : { type, coin };

const subscriptionFor = (spec: Pick<Subscription, 'key' | 'subscription' | 'fromAnswer'>, now: number): Subscription => ({
  ...spec,
  liveSinceMs: null,
  askedMs: now,
  subscribedMs: now,
  book: null,
  trades: null,
  marks: null,
  candles: new Map(),
  coveredFromMs: null,
  ctxs: null,
  listing: null,
});

interface Asked {
  readonly key: string;
  readonly sub: Subscription['subscription'];
  readonly window?: { readonly startTime: number; readonly endTime: number };
}

function subscriptionOf(body: Record<string, Json>): Asked | null {
  const keys = Object.keys(body).sort().join(',');
  if ((body.type === 'l2Book' || body.type === 'recentTrades') && keys === 'coin,type' && typeof body.coin === 'string') {
    const type = body.type === 'l2Book' ? 'l2' : 'trades';
    return { key: `${type}:${body.coin}`, sub: wire(type, body.coin) };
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
  if (s.type === 'l2') return typeof s.c === 'string' ? `l2:${s.c}` : null;
  if (typeof s.coin !== 'string') return null;
  if (s.type === 'trades') return `trades:${s.coin}`;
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

function mergeMarks(kept: Map<string, string>, pushed: Record<string, unknown>): Map<string, string> {
  const changed = new Map<string, string>();
  for (const [coin, row] of Object.entries(pushed)) {
    const mark = isObj(row) ? row.markPx : undefined;
    if (typeof mark !== 'string' || !/^\d+(\.\d+)?$/.test(mark) || kept.get(coin) === mark) continue;
    kept.set(coin, mark);
    changed.set(coin, mark);
  }
  return changed;
}

function timeOf(text: string): number | null {
  try {
    const answer: unknown = JSON.parse(text);
    return isObj(answer) && typeof answer.time === 'number' && Number.isSafeInteger(answer.time) ? answer.time : null;
  } catch {
    return null;
  }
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
  private readonly onAccountLive: ((user: string, live: boolean) => void) | null;
  private readonly liveAccountUsers = new Set<string>();
  private readonly unpack: ((base64: string) => string) | null;
  private neverOpened = 0;
  private socket: { ws: MarketStreamSocket; open: boolean; heardMs: number } | null = null;
  private stopTicks: (() => void) | null = null;
  private stopReconnect: (() => void) | null = null;
  private closed = false;
  /** The venue ends every connection after about 10 minutes, so the wait between two runs from when the last one opened. */
  private triedAtMs = Number.NEGATIVE_INFINITY;
  private readonly subs = new Map<string, Subscription>();
  private readonly watchers = {
    l2: new Map<string, Set<BookStreamWatcher>>(),
    trades: new Map<string, Set<TradesStreamWatcher>>(),
    fastAssetCtxs: new Map<string, Set<MarksStreamWatcher>>(),
  };
  private readonly droppedCoins = new Set<string>();
  private readonly bookReadMs = new Map<string, number>();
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
    this.onAccountLive = options.onAccountLive ?? null;
    this.unpack = options.unpack ?? null;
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
    if (sub.subscription.type === 'l2') return this.bookWithin(sub, now, BOOK_FRESH_MS)?.text;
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

  /** When the open connection last said anything at all. Null while there is none. */
  heardAt(): number | null {
    return this.socket?.open ? this.socket.heardMs : null;
  }

  forgetAccount(user: string, how: { readonly isSameKind?: boolean } = {}): void {
    this.account?.forget(user, how);
  }

  /** The last thing pushed about an account while the connection told of it, and when that was. */
  latest(body: Record<string, Json>): { readonly text: string; readonly atMs: number } | undefined {
    const asked = this.account?.asked(body) ?? null;
    const heardMs = this.heardAt();
    if (asked === null || heardMs === null || this.accountLiveSince(asked) === null) return undefined;
    return this.account?.latest(asked, heardMs);
  }

  /** Nothing is told of this account any more: another one can have its place. */
  leaveAccount(user: string): void {
    for (const sub of [...this.subs.values()]) if ('user' in sub.subscription && sub.subscription.user === user) this.unsubscribe(sub);
    this.account?.forget(user);
  }

  /** Until the next thing is pushed about this, for so long at most. Null: nothing of it comes over this connection. */
  untilPushed(body: Record<string, Json>, ms: number): Promise<void> | null {
    const asked = this.account?.asked(body) ?? null;
    const key = asked === null ? undefined : accountKey(asked.own);
    return key === undefined || !this.subs.has(key) ? null : this.waitFor(key, ms);
  }

  untilLive(body: Record<string, Json>): Promise<void> | null {
    const asked = this.account?.asked(body) ?? null;
    // Everything else of an account can be asked for at once.
    if (this.account !== null && asked?.own.type !== 'twapStates') return null;
    const key = asked === null ? subscriptionOf(body)?.key : accountKey(asked.own);
    const sub = key === undefined ? undefined : this.subs.get(key);
    const type = sub?.subscription.type;
    if (!sub) return null;
    const now = this.now();
    if (type === 'l2') {
      if (sub.book === null || !this.socketHealthy(now)) return null;
      this.renew(sub, now);
      if (this.subs.get(sub.key) !== sub) return null;
    } else if (asked !== null) {
      if (this.account?.answer(asked, now) !== undefined) return null;
    } else if (type === 'candle' ? sub.liveSinceMs !== null : type !== 'trades' || sub.trades !== null) return null;
    if (now - sub.subscribedMs >= LIVE_WAIT_MS) return null;
    return this.waitFor(sub.key, LIVE_WAIT_MS);
  }

  private waitFor(key: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const waiters = this.waiting.get(key) ?? new Set<() => void>();
      this.waiting.set(key, waiters);
      let stop: (() => void) | null = null;
      const done = () => {
        waiters.delete(done);
        stop?.();
        resolve();
      };
      waiters.add(done);
      stop = this.after(ms, done);
    });
  }

  private release(key: string): void {
    const waiters = this.waiting.get(key);
    this.waiting.delete(key);
    for (const done of Array.from(waiters ?? [])) done();
  }

  watchBook(coin: string, watcher: BookStreamWatcher): () => void {
    return this.watchCoin({ type: 'l2', coin, watcher, all: this.watchers.l2 }, (existing, now) => {
      const book = this.socketHealthy(now) ? this.bookWithin(existing, now, BOOK_QUIET_MS + PING_MS) : null;
      if (book !== null) watcher.onBook({ payload: book.answer, timeMs: book.held.timeMs, afterDrop: false });
    });
  }

  watchTrades(coin: string, watcher: TradesStreamWatcher): () => void {
    return this.watchCoin({ type: 'trades', coin, watcher, all: this.watchers.trades }, (existing, now) => {
      if (existing.liveSinceMs === null || !this.socketHealthy(now)) return;
      watcher.onTrades([...(existing.trades ?? [])].reverse());
    });
  }

  watchMarks(watcher: MarksStreamWatcher): () => void {
    if (this.unpack === null) {
      watcher.onRefusal('venue market stream cannot read compressed marks here');
      return () => {};
    }
    return this.watchCoin({ type: 'fastAssetCtxs', coin: EVERY_COIN, watcher, all: this.watchers.fastAssetCtxs }, (existing, now) => {
      if (existing.liveSinceMs === null || !this.socketHealthy(now) || existing.marks === null) return;
      watcher.onMarks(existing.marks, true);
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
      } else if (this.socket === null && now - this.triedAtMs < this.reconnectMs) {
        if (type === 'l2') this.droppedCoins.add(coin);
        watcher.onRefusal('venue market stream is reconnecting');
        this.scheduleReconnect(now);
      } else {
        const sub = this.subscribe({ key, subscription: wire(type, coin), fromAnswer: false }, now);
        if (sub === null) {
          if (type === 'l2') this.droppedCoins.add(coin);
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
      if (type === 'l2') this.droppedCoins.delete(coin);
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
          this.triedAtMs = Number.NEGATIVE_INFINITY;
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
    if (of?.sub.type === 'l2') {
      const timeMs = timeOf(text);
      if (timeMs !== null) this.bookReadMs.set(of.key, Math.max(timeMs, this.bookReadMs.get(of.key) ?? 0));
      return;
    }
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
    const wait = Math.max(0, this.reconnectMs - (now - this.triedAtMs));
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
    this.makeRoom(now);
    if (this.subs.size >= MAX_SUBSCRIPTIONS) return null;
    if (this.socket === null) {
      if (now - this.triedAtMs < Math.min(this.reconnectMs * 2 ** this.neverOpened, RECONNECT_MAX_MS)) return null;
      this.open(now);
      if (this.socket === null) return null;
    }
    const sub = subscriptionFor(spec, now);
    this.subs.set(sub.key, sub);
    if ('user' in sub.subscription && typeof sub.subscription.user === 'string') this.refreshAccountLive(sub.subscription.user);
    if (this.socket.open) this.send({ method: 'subscribe', subscription: sub.subscription });
    return sub;
  }

  private open(now: number): void {
    this.stopReconnect?.();
    this.stopReconnect = null;
    if (this.account !== null) this.neverOpened += 1;
    this.triedAtMs = now;
    let ws: MarketStreamSocket;
    try {
      ws = this.connect(this.url);
    } catch (error) {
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
          this.subs.set(key, subscriptionFor({ key, subscription: wire(type, coin), fromAnswer: false }, openedAt));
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
      else if (this.quiet(sub, now)) this.renew(sub, now);
      if (this.socket === null) return;
    }
    if (this.subs.size === 0 && !this.hasAnyWatchers()) {
      this.drop('venue market stream idle', false);
      this.triedAtMs = Number.NEGATIVE_INFINITY;
      return;
    }
    if (this.socket.open) this.send({ method: 'ping' });
  }

  private *watchedCoins(): Generator<[WatchedType, string]> {
    for (const coin of this.watchers.l2.keys()) yield ['l2', coin];
    for (const coin of this.watchers.trades.keys()) yield ['trades', coin];
    for (const coin of this.watchers.fastAssetCtxs.keys()) yield ['fastAssetCtxs', coin];
  }

  private idle(sub: Subscription, now: number, forMs: number): boolean {
    const { type, coin, c } = sub.subscription;
    const market = coin ?? c;
    if (type === 'fastAssetCtxs' && this.hasWatchers(type, EVERY_COIN)) return false;
    if ((type === 'l2' || type === 'trades') && market !== undefined && this.hasWatchers(type, market)) return false;
    return now - sub.askedMs >= forMs;
  }

  /** External: `l2` says nothing while a book stands still, so silence alone does not show that its subscription still works. */
  private quiet(sub: Subscription, now: number): boolean {
    const { type, c } = sub.subscription;
    if (type !== 'l2' || c === undefined || !this.socket?.open) return false;
    return now - (sub.book?.atMs ?? sub.subscribedMs) >= BOOK_QUIET_MS && (sub.book === null || this.hasWatchers('l2', c));
  }

  private renew(sub: Subscription, now: number): void {
    if (now - sub.subscribedMs < BOOK_FRESH_MS || !this.socket?.open) return;
    sub.subscribedMs = now;
    this.send({ method: 'unsubscribe', subscription: sub.subscription });
    this.send({ method: 'subscribe', subscription: sub.subscription });
  }

  private bookWithin(sub: Subscription, now: number, ms: number): Subscription['book'] {
    const { book } = sub;
    return book !== null && now - book.atMs < ms && book.held.timeMs >= (this.bookReadMs.get(sub.key) ?? 0) ? book : null;
  }

  private outOfStep(coin: string, reason: string): void {
    const sub = this.subs.get(`l2:${coin}`);
    if (!sub) return;
    const detail = `venue market stream: the ${coin} book is out of step and starts again: ${reason}`;
    this.warn(detail);
    sub.book = null;
    const watchers = this.watchers.l2.get(coin);
    if (watchers) this.droppedCoins.add(coin);
    this.renew(sub, this.now());
    for (const watcher of Array.from(watchers ?? [])) watcher.onRefusal(detail);
  }

  private onL2(payload: Json, now: number): void {
    let message: L2Message;
    try {
      message = l2Message(payload, this.unpack);
    } catch (error) {
      const named = isObj(payload) ? [payload.s, payload.u].filter(isObj).map((part) => part.coin ?? part.c) : [];
      const [coin] = named;
      const lost =
        typeof coin === 'string' ? [coin] : [...this.subs.values()].flatMap(({ subscription: s }) => (s.type === 'l2' && s.c ? [s.c] : []));
      for (const each of lost) this.outOfStep(each, messageOf(error));
      return;
    }
    const coin = 'whole' in message ? message.whole.coin : message.coin;
    const sub = this.subs.get(`l2:${coin}`);
    if (sub?.liveSinceMs == null) return;
    let held: L2Book;
    if ('whole' in message) held = message.whole;
    else {
      if (sub.book === null) return;
      try {
        held = l2Changed(sub.book.held, message.change);
      } catch (error) {
        this.outOfStep(coin, messageOf(error));
        return;
      }
    }
    const answer = l2BookAnswer(held);
    sub.book = { held, answer, text: JSON.stringify(answer), atMs: now };
    this.release(sub.key);
    const watchers = this.watchers.l2.get(coin);
    if (!watchers || watchers.size === 0 || this.bookWithin(sub, now, BOOK_FRESH_MS) === null) return;
    const afterDrop = this.droppedCoins.delete(coin);
    for (const watcher of Array.from(watchers)) watcher.onBook({ payload: answer, timeMs: held.timeMs, afterDrop });
  }

  private unsubscribe(sub: Subscription): void {
    this.subs.delete(sub.key);
    this.account?.release(sub.key);
    if ('user' in sub.subscription && typeof sub.subscription.user === 'string') this.refreshAccountLive(sub.subscription.user);
    if (this.socket?.open) this.send({ method: 'unsubscribe', subscription: sub.subscription });
  }

  private isAccountLive(user: string): boolean {
    if (!this.socketHealthy(this.now())) return false;
    const required = [`clearinghouseState:${user}:`, `spotState:${user}:`, `userFills:${user}:`, `orderUpdates:${user}:`];
    for (const key of required) {
      const sub = this.subs.get(key);
      if (!sub || sub.liveSinceMs === null) return false;
    }
    const dexPrefix = `clearinghouseState:${user}:`;
    for (const [key, sub] of this.subs) {
      if (key.startsWith(dexPrefix) && sub.liveSinceMs === null) return false;
    }
    return true;
  }

  private refreshAccountLive(user: string): void {
    if (this.onAccountLive === null) return;
    const live = this.isAccountLive(user);
    if (live === this.liveAccountUsers.has(user)) return;
    if (live) this.liveAccountUsers.add(user);
    else this.liveAccountUsers.delete(user);
    this.onAccountLive(user, live);
  }

  private clearAccountLive(): void {
    if (this.onAccountLive === null || this.liveAccountUsers.size === 0) return;
    const users = [...this.liveAccountUsers];
    this.liveAccountUsers.clear();
    for (const user of users) this.onAccountLive(user, false);
  }

  private makeRoom(now: number): void {
    if (this.subs.size < MAX_SUBSCRIPTIONS) return;
    const [oldest] = [...this.subs.values()].filter((s) => this.idle(s, now, IDLE_MS)).sort((a, b) => a.askedMs - b.askedMs);
    if (oldest) this.unsubscribe(oldest);
  }

  private notifyAllWatchers(reason: string): void {
    for (const [coin, watchers] of this.watchers.l2) {
      this.droppedCoins.add(coin);
      for (const watcher of Array.from(watchers)) watcher.onRefusal(reason);
    }
    for (const watchers of this.watchers.trades.values()) for (const watcher of Array.from(watchers)) watcher.onRefusal(reason);
    this.refuseMarks(reason);
  }

  private refuseMarks(reason: string): void {
    for (const watcher of Array.from(this.watchers.fastAssetCtxs.get(EVERY_COIN) ?? [])) watcher.onRefusal(reason);
  }

  private hearMarks(payload: unknown): void {
    const sub = this.subs.get(`fastAssetCtxs:${EVERY_COIN}`);
    if (sub?.liveSinceMs == null || this.unpack === null) return;
    let pushed: unknown = null;
    try {
      pushed = JSON.parse(this.unpack(String(payload)));
    } catch (error) {
      this.warn(`venue market stream: unreadable marks: ${messageOf(error)}`);
    }
    if (!isObj(pushed)) {
      sub.marks = null;
      sub.liveSinceMs = null;
      this.refuseMarks('venue marks could not be read');
      this.send({ method: 'unsubscribe', subscription: sub.subscription });
      this.after(this.reconnectMs, () => {
        if (this.subs.get(sub.key) === sub && this.socket?.open) this.send({ method: 'subscribe', subscription: sub.subscription });
      });
      return;
    }
    const whole = sub.marks === null;
    sub.marks ??= new Map();
    const changed = mergeMarks(sub.marks, pushed);
    for (const watcher of Array.from(this.watchers.fastAssetCtxs.get(EVERY_COIN) ?? []))
      watcher.onMarks(whole ? sub.marks : changed, whole);
  }

  private drop(reason = 'venue market stream dropped', notify = true): void {
    const socket = this.socket;
    this.socket = null;
    this.subs.clear();
    this.account?.drop();
    this.clearAccountLive();
    for (const key of Array.from(this.waiting.keys())) this.release(key);
    this.stopTicks?.();
    this.stopTicks = null;
    if (socket !== null) {
      socket.ws.onopen = socket.ws.onmessage = socket.ws.onclose = socket.ws.onerror = null;
      try {
        socket.ws.close();
      } catch {}
    }
    if (notify) this.notifyAllWatchers(reason);
    if (!this.closed && this.hasAnyWatchers()) this.scheduleReconnect(this.now());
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
          if ('user' in sub.subscription && typeof sub.subscription.user === 'string') this.refreshAccountLive(sub.subscription.user);
          if (sub.subscription.type === 'candle') this.release(sub.key);
          const coin = sub.subscription.coin;
          if (sub.subscription.type === 'trades' && coin !== undefined)
            for (const watcher of Array.from(this.watchers.trades.get(coin) ?? [])) watcher.onTrades([]);
        }
        return;
      }
      case 'l2': {
        if (payload !== undefined) this.onL2(payload, now);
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
        return this.hearMarks(payload);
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
        this.release(accountSubscriptionKey(isObj(payload) ? { ...payload, type: message.channel } : null) ?? '');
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
