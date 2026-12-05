/**
 * The venue's market data, live: one socket per browser tab to svc-ws's multiplexed door (`/ws/stream`), however many
 * panels watch however many markets. svc-ws reads the venue once for everybody (its book is pushed to it as the venue
 * moves, its candles are one read per market and interval), so a desk on the stream costs the venue nothing more.
 *
 * A panel watches a channel (a market's book, its venue trades, or its candles at one interval) through `useVenueRead`'s `live` option
 * (`shared-read.ts`), which stops its poll while the channel is live and polls again the moment it is `down`. `down` is
 * told when the socket closes or errs, the door refuses the channel, svc-ws says the venue's book is unavailable, or a
 * book delta does not follow the one before it (a resync is asked for, and the next snapshot brings it back). A market's
 * trades are live once svc-ws says the venue's push is (`trades.live`) or sends a print, and down at `trades.unavailable`.
 */
import { isRecord } from '@intafaced/contracts/guards';
import { openLiveStream, type OpenSocket } from '../../../shared/live-socket';
import { LinkedDepth } from '../depth';

/** The intervals svc-ws streams candles for (svc-ws `MUX_INTERVALS`); any other interval stays on its poll. */
export const LIVE_CANDLE_INTERVALS: readonly string[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const LIVE_RECONNECT_MS = 2_000;
/** A socket nobody watches any more is closed this long after the last panel left, so a market switch keeps it. */
const LIVE_LINGER_MS = 5_000;

export type LiveChannel =
  | { readonly ch: 'book'; readonly market: string }
  | { readonly ch: 'trades'; readonly market: string }
  | { readonly ch: 'candles'; readonly market: string; readonly interval: string };

/** One of the venue's public prints as svc-ws pushes it (its trade id the venue's own). */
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

/** What the stream says now: the whole book (best first on each side), or the candle that changed. `at` is when it came. */
export type LiveUpdate =
  | {
      readonly ch: 'book';
      readonly bids: readonly (readonly [string, string])[];
      readonly asks: readonly (readonly [string, string])[];
      readonly at: number;
    }
  | { readonly ch: 'candles'; readonly candle: LiveCandle; readonly at: number }
  /** New prints, newest first; none when svc-ws says the venue's trades push is live (a quiet market is live, not missing). */
  | { readonly ch: 'trades'; readonly prints: readonly LivePrint[]; readonly at: number };

export interface LiveWatcher {
  update(update: LiveUpdate): void;
  down(): void;
}

export interface LiveMarket {
  /** Watches `channel` until the returned stop is called. */
  watch(channel: LiveChannel, watcher: LiveWatcher): () => void;
}

const DECIMAL = /^\d+(\.\d+)?$/;
const keyOf = (c: LiveChannel) => (c.ch === 'candles' ? `candles:${c.market}:${c.interval}` : `${c.ch}:${c.market}`);
const wireOf = (c: LiveChannel) =>
  c.ch === 'candles' ? { ch: 'candles', market: c.market, interval: c.interval } : { ch: c.ch, market: c.market };

interface Sub {
  readonly channel: LiveChannel;
  readonly watchers: Set<LiveWatcher>;
  /** The market id svc-ws's ack named; frames carry it. Until the ack, the market the channel names (svc-ws may send the
   * first snapshot before its ack). Null once refused or the socket is lost. */
  marketId: string | null;
  depth: LinkedDepth | null;
  /** The newest update while the channel is live, told at once to a panel that joins it. */
  last: LiveUpdate | null;
}

function candleOf(data: Record<string, unknown>): LiveCandle | null {
  const { t, o, h, l, c, v } = data;
  if (typeof t !== 'number' || !Number.isSafeInteger(t) || t < 0) return null;
  for (const x of [o, h, l, c, v]) if (typeof x !== 'string' || !DECIMAL.test(x)) return null;
  return { t, o: o as string, h: h as string, l: l as string, c: c as string, v: v as string };
}

/** A venue print on svc-ws's trades channel; our engine's prints carry no trade id and are not the venue's tape. */
function printOf(data: Record<string, unknown>): LivePrint | null {
  const { tradeId, price, quantity, side, ts } = data;
  if (typeof tradeId !== 'string' || tradeId === '' || typeof ts !== 'string' || Number.isNaN(Date.parse(ts))) return null;
  if (typeof price !== 'string' || !DECIMAL.test(price) || typeof quantity !== 'string' || !DECIMAL.test(quantity)) return null;
  return { tradeId, price, amount: quantity, takerSide: side === 'buy' || side === 'sell' ? side : null, tradedAt: ts };
}

/**
 * A live market over one socket to `url()` (null: no stream here, every channel stays on its poll). `open` is a test's
 * own socket; `now` its clock.
 */
export function createLiveMarket(
  url: () => string | null,
  options: { readonly open?: OpenSocket; readonly retryMs?: number; readonly lingerMs?: number; readonly now?: () => number } = {},
): LiveMarket {
  const subs = new Map<string, Sub>();
  const asks = new Map<string, string[]>();
  const now = options.now ?? Date.now;
  let stop: (() => void) | null = null;
  let send: ((data: string) => void) | null = null;
  let linger: ReturnType<typeof setTimeout> | undefined;
  let op = 0;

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
    for (const s of list) s.marketId ??= s.channel.market;
    asks.set(
      id,
      list.map((s) => keyOf(s.channel)),
    );
    write({ op: 'subscribe', id, channels: list.map((s) => wireOf(s.channel)) });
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
        if (result.ok === true && typeof result.market === 'string') {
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
      sub.depth ??= new LinkedDepth(sub.marketId ?? sub.channel.market);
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
    if (body.ch === 'candles' && data.type === 'candle') {
      const sub = found('candles', body.market, body.interval);
      const candle = candleOf(data);
      if (sub && candle) tell(sub, { ch: 'candles', candle, at: now() });
    }
  };

  const lost = () => {
    send = null;
    asks.clear();
    for (const sub of subs.values()) {
      sub.marketId = null;
      down(sub);
      sub.depth = null;
    }
  };

  const start = () => {
    const at = url();
    if (at === null) return;
    stop = openLiveStream(
      at,
      {
        admit: () => true,
        open: (_connection, sender) => {
          send = sender;
          subscribe([...subs.values()]);
        },
        message,
        error: lost,
        reconnecting: lost,
      },
      options.retryMs ?? LIVE_RECONNECT_MS,
      options.open,
    );
  };

  return {
    watch(channel, watcher) {
      clearTimeout(linger);
      const key = keyOf(channel);
      let sub = subs.get(key);
      if (!sub) {
        sub = { channel, watchers: new Set(), marketId: null, depth: null, last: null };
        subs.set(key, sub);
        subscribe([sub]);
      }
      sub.watchers.add(watcher);
      if (sub.last) watcher.update(sub.last);
      if (stop === null) start();
      const own = sub;
      return () => {
        own.watchers.delete(watcher);
        if (own.watchers.size > 0 || subs.get(key) !== own) return;
        subs.delete(key);
        if (send) write({ op: 'unsubscribe', channels: [wireOf(own.channel)] });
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

/** The tab's one live market: every panel's stream rides this socket. */
export const liveMarket: LiveMarket = createLiveMarket(streamUrl);
