import { isRecord } from '@intafaced/contracts/guards';
import { openLiveStream, type OpenSocket } from '../../../shared/live-socket';
import { readArrived, watchLink } from '../../../data/feed-link';
import { LinkedDepth } from '../depth';

export const LIVE_CANDLE_INTERVALS: readonly string[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w'];
const LIVE_RECONNECT_MS = 2_000;
const LIVE_LINGER_MS = 5_000;
const SILENT_MS = 12_000;
const ANSWER_MS = 5_000;
const LISTEN_MS = 2_500;

export type LiveChannel =
  | { readonly ch: 'marks' }
  | { readonly ch: 'book'; readonly market: string }
  | { readonly ch: 'trades'; readonly market: string }
  | { readonly ch: 'candles'; readonly market: string; readonly interval: string };

export interface LivePrint {
  readonly tradeId: string;
  readonly price: string;
  readonly amount: string;
  readonly takerSide: 'buy' | 'sell' | null;
  readonly tradedAt: string;
}

export interface LiveCandle {
  readonly t: number;
  readonly o: string;
  readonly h: string;
  readonly l: string;
  readonly c: string;
  readonly v: string;
}

export type LiveUpdate =
  | {
      readonly ch: 'book';
      readonly bids: readonly (readonly [string, string])[];
      readonly asks: readonly (readonly [string, string])[];
      readonly at: number;
    }
  | { readonly ch: 'candles'; readonly candle: LiveCandle; readonly at: number }
  | {
      readonly ch: 'marks';
      readonly whole: boolean;
      /** Null: the stream carried this market's mark and has taken it back. */
      readonly marks: ReadonlyMap<string, string | null>;
      /** When the exchange's side says these were the marks. Not when they came here. */
      readonly at: number;
      /** For marks gathered from several updates: the moment of each. */
      readonly times?: ReadonlyMap<string, number>;
    }
  | { readonly ch: 'trades'; readonly prints: readonly LivePrint[]; readonly at: number };

export interface LiveWatcher {
  update(update: LiveUpdate): void;
  down(): void;
}

export interface LiveMarket {
  watch(channel: LiveChannel, watcher: LiveWatcher): () => void;
  readonly isOpen?: () => boolean;
}

const DECIMAL = /^\d+(\.\d+)?$/;
const EVERY_MARKET = '*';
const marketOf = (c: LiveChannel) => (c.ch === 'marks' ? EVERY_MARKET : c.market);
const keyOf = (c: LiveChannel) => (c.ch === 'candles' ? `candles:${c.market}:${c.interval}` : `${c.ch}:${marketOf(c)}`);
const wireOf = (c: LiveChannel): LiveChannel => {
  if (c.ch === 'marks') return { ch: 'marks' };
  return c.ch === 'candles' ? { ch: 'candles', market: c.market, interval: c.interval } : { ch: c.ch, market: c.market };
};

interface Sub {
  readonly channel: LiveChannel;
  readonly watchers: Set<LiveWatcher>;
  marketId: string | null;
  depth: LinkedDepth | null;
  last: LiveUpdate | null;
}

function candleOf(data: Record<string, unknown>): LiveCandle | null {
  const { t, o, h, l, c, v } = data;
  if (typeof t !== 'number' || !Number.isSafeInteger(t) || t < 0) return null;
  for (const x of [o, h, l, c, v]) if (typeof x !== 'string' || !DECIMAL.test(x)) return null;
  return { t, o: o as string, h: h as string, l: l as string, c: c as string, v: v as string };
}

function printOf(data: Record<string, unknown>): LivePrint | null {
  const { tradeId, price, quantity, side, ts } = data;
  if (typeof tradeId !== 'string' || tradeId === '' || typeof ts !== 'string' || Number.isNaN(Date.parse(ts))) return null;
  if (typeof price !== 'string' || !DECIMAL.test(price) || typeof quantity !== 'string' || !DECIMAL.test(quantity)) return null;
  return { tradeId, price, amount: quantity, takerSide: side === 'buy' || side === 'sell' ? side : null, tradedAt: ts };
}

function marksOf(data: Record<string, unknown>): ReadonlyMap<string, string> | null {
  if (!isRecord(data.marks)) return null;
  const marks = new Map<string, string>();
  for (const [symbol, mark] of Object.entries(data.marks)) if (typeof mark === 'string' && DECIMAL.test(mark)) marks.set(symbol, mark);
  return marks;
}

/** A moment that no date can hold would throw where it is written out. */
const momentOf = (at: unknown): number | null =>
  typeof at === 'number' && Number.isSafeInteger(at) && at > 0 && !Number.isNaN(new Date(at).getTime()) ? at : null;

export function createLiveMarket(
  url: () => string | null,
  options: {
    readonly open?: OpenSocket;
    readonly retryMs?: number;
    readonly lingerMs?: number;
    readonly now?: () => number;
    readonly link?: typeof watchLink;
  } = {},
): LiveMarket {
  const subs = new Map<string, Sub>();
  const asks = new Map<string, string[]>();
  const pendingSub = new Map<string, Sub>();
  const pendingUnsub = new Map<string, Sub>();
  let flushQueued = false;
  const now = options.now ?? Date.now;
  let stop: (() => void) | null = null;
  let send: ((data: string) => void) | null = null;
  let linger: ReturnType<typeof setTimeout> | undefined;
  let op = 0;
  let heardAt = 0;
  let askedAt: number | null = null;
  let onStale: (() => void) | null = null;

  const heard = () => {
    readArrived();
    heardAt = now();
    askedAt = null;
  };
  const write = (frame: unknown) => {
    try {
      send?.(JSON.stringify(frame));
    } catch {
      return;
    }
  };
  const subscribe = (list: readonly Sub[]) => {
    if (!send || list.length === 0) return;
    const id = `live-${++op}`;
    for (const s of list) s.marketId ??= marketOf(s.channel);
    asks.set(
      id,
      list.map((s) => keyOf(s.channel)),
    );
    write({ op: 'subscribe', id, channels: list.map((s) => wireOf(s.channel)) });
  };
  const flushWire = () => {
    flushQueued = false;
    if (!send) {
      pendingSub.clear();
      pendingUnsub.clear();
      return;
    }
    if (pendingUnsub.size > 0) {
      const channels = [...pendingUnsub.values()].map((s) => wireOf(s.channel));
      pendingUnsub.clear();
      write({ op: 'unsubscribe', channels });
    }
    if (pendingSub.size > 0) {
      const list = [...pendingSub.values()].filter((s) => subs.get(keyOf(s.channel)) === s);
      pendingSub.clear();
      subscribe(list);
    }
  };
  const scheduleWire = () => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(flushWire);
  };
  const down = (sub: Sub) => {
    sub.depth?.invalidate();
    sub.last = null;
    for (const w of sub.watchers) w.down();
  };
  const tell = (sub: Sub, update: LiveUpdate) => {
    sub.last = update.ch === 'book' ? update : update.ch === 'trades' ? { ...update, prints: [] } : null;
    for (const w of sub.watchers) w.update(update);
  };
  const found = (ch: LiveChannel['ch'], market: unknown, interval?: unknown): Sub | undefined => {
    for (const sub of subs.values())
      if (sub.channel.ch === ch && sub.marketId === market && (sub.channel.ch !== 'candles' || sub.channel.interval === interval))
        return sub;
    return undefined;
  };

  const message = (raw: unknown) => {
    // A buffered pre-sleep frame delivered after prolonged silence (past SILENT_MS + ANSWER_MS) must not be stamped as fresh.
    if (heardAt > 0 && now() - heardAt >= SILENT_MS + ANSWER_MS) {
      onStale?.();
      return;
    }
    heard();
    let body: unknown;
    try {
      body = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!isRecord(body)) return;
    if (body.op === 'ack' && typeof body.id === 'string' && Array.isArray(body.results)) {
      const keys = asks.get(body.id);
      asks.delete(body.id);
      if (!keys) return;
      for (const result of body.results) {
        if (!isRecord(result) || typeof result.i !== 'number') continue;
        const sub = subs.get(keys[result.i] ?? '');
        if (!sub) continue;
        if (result.ok === true && sub.channel.ch === 'marks') sub.marketId = EVERY_MARKET;
        else if (result.ok === true && typeof result.market === 'string') {
          if (sub.channel.ch === 'book' && sub.depth?.marketId !== result.market) sub.depth = new LinkedDepth(result.market);
          sub.marketId = result.market;
        } else {
          sub.marketId = null;
          down(sub);
        }
      }
      return;
    }
    if (!isRecord(body.data)) return;
    const data = body.data;
    if (body.ch === 'book') {
      const sub = found('book', body.market);
      if (!sub) return;
      sub.depth ??= new LinkedDepth(sub.marketId ?? marketOf(sub.channel));
      if (data.type === 'status') return down(sub);
      const verdict = sub.depth.receive(data, now());
      if (verdict === 'accepted') {
        const read = sub.depth.read(now());
        tell(sub, { ch: 'book', bids: read.bids, asks: read.asks, at: now() });
      } else if (verdict === 'gap' || verdict === 'invalid') {
        down(sub);
        write({ op: 'resync', id: 'live-resync', channels: [wireOf(sub.channel)] });
      }
      return;
    }
    if (body.ch === 'trades') {
      const sub = found('trades', body.market);
      if (!sub) return;
      if (data.type === 'status') {
        if (data.code === 'trades.live') tell(sub, { ch: 'trades', prints: [], at: now() });
        else down(sub);
        return;
      }
      const print = data.type === 'trade' ? printOf(data) : null;
      if (print) tell(sub, { ch: 'trades', prints: [print], at: now() });
      return;
    }
    if (body.ch === 'marks') {
      const sub = found('marks', EVERY_MARKET);
      if (!sub) return;
      if (data.type === 'status') return down(sub);
      const marks = data.type === 'snapshot' || data.type === 'update' ? marksOf(data) : null;
      const at = momentOf(data.at);
      if (marks && at !== null) tell(sub, { ch: 'marks', whole: data.type === 'snapshot', marks, at });
      return;
    }
    if (body.ch === 'candles') {
      const sub = found('candles', body.market, body.interval);
      if (!sub) return;
      if (data.type === 'status') return down(sub);
      const candle = data.type === 'candle' ? candleOf(data) : null;
      if (candle) tell(sub, { ch: 'candles', candle, at: now() });
    }
  };

  const lost = () => {
    send = null;
    asks.clear();
    pendingSub.clear();
    pendingUnsub.clear();
    for (const sub of subs.values()) {
      sub.marketId = null;
      down(sub);
      sub.depth = null;
    }
  };

  const connect = (at: string) => {
    heard();
    return openLiveStream(
      at,
      {
        admit: () => true,
        open: (_connection, sender) => {
          heard();
          send = sender;
          subscribe([...subs.values()]);
        },
        message,
        error: lost,
        reconnecting: () => {
          heard();
          lost();
        },
      },
      options.retryMs ?? LIVE_RECONNECT_MS,
      options.open,
      // Spread the first reconnect across clients. A continuing outage keeps the normal interval.
      options.retryMs === undefined ? () => 150 + Math.floor(Math.random() * 100) : undefined,
    );
  };

  const ask = () => {
    if (askedAt !== null) return;
    askedAt = now();
    const [cheapest] = [...subs.values()].sort((a, b) => Number(b.channel.ch === 'trades') - Number(a.channel.ch === 'trades'));
    if (cheapest) write({ op: 'resync', id: 'live-heard', channels: [wireOf(cheapest.channel)] });
  };

  const start = () => {
    const at = url();
    if (at === null) return;
    let close = connect(at);
    const reopen = () => {
      close();
      lost();
      close = connect(at);
    };
    onStale = reopen;
    const listen = setInterval(() => {
      if (subs.size === 0) return;
      if (askedAt !== null && now() - askedAt >= ANSWER_MS) reopen();
      else if (now() - heardAt >= SILENT_MS) ask();
    }, LISTEN_MS);
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (subs.size === 0) return;
      if (now() - heardAt >= SILENT_MS) reopen();
      else if (now() - heardAt >= 3_000) ask();
    };
    const doc = typeof document !== 'undefined' ? document : null;
    doc?.addEventListener('visibilitychange', onVis);
    const unlink = (options.link ?? watchLink)((event) => {
      // Reopen on wake only when the socket has been silent for at least SILENT_MS (e.g. half-open after sleep); otherwise probe a healthy socket without dropping it.
      if (event === 'woke') {
        if (now() - heardAt >= SILENT_MS) reopen();
        else ask();
      } else if (event !== 'answered') {
        reopen();
      }
    });
    stop = () => {
      onStale = null;
      clearInterval(listen);
      doc?.removeEventListener('visibilitychange', onVis);
      unlink();
      close();
    };
  };

  return {
    isOpen: () => send !== null,
    watch(channel, watcher) {
      clearTimeout(linger);
      const key = keyOf(channel);
      let sub = subs.get(key);
      if (!sub) {
        const reused = pendingUnsub.get(key);
        if (reused) {
          pendingUnsub.delete(key);
          sub = reused;
          subs.set(key, sub);
        } else {
          sub = { channel, watchers: new Set(), marketId: null, depth: null, last: null };
          subs.set(key, sub);
          if (send) {
            pendingSub.set(key, sub);
            scheduleWire();
          }
        }
      }
      sub.watchers.add(watcher);
      // Replay a cached snapshot only when the socket itself is open and recently heard from (quiet markets on healthy sockets stay live; silent/sleeping sockets do not).
      if (sub.last && send !== null && now() - heardAt < SILENT_MS) watcher.update(sub.last);
      if (stop === null) start();
      const own = sub;
      return () => {
        own.watchers.delete(watcher);
        if (own.watchers.size > 0 || subs.get(key) !== own) return;
        subs.delete(key);
        if (pendingSub.delete(key)) {
          // Never sent subscribe yet: skip unsubscribe too.
        } else if (send) {
          pendingUnsub.set(key, own);
          scheduleWire();
        }
        if (subs.size > 0) return;
        linger = setTimeout(() => {
          if (subs.size > 0) return;
          stop?.();
          stop = null;
          send = null;
          asks.clear();
        }, options.lingerMs ?? LIVE_LINGER_MS);
      };
    },
  };
}

const streamUrl = (): string | null =>
  typeof WebSocket === 'undefined' || typeof location === 'undefined'
    ? null
    : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws/stream`;

export const liveMarket: LiveMarket = createLiveMarket(streamUrl);
