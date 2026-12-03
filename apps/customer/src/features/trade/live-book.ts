/**
 * Live order book from svc-ws's multiplexed book channel (`/ws/stream`, channel `book`), opened through the app's
 * one live stream (`useLiveSocket`). Snapshots and sequenced deltas are verified and applied by `LinkedDepth`; a
 * sequence gap asks the door to resync, and an unavailable notice, refusal or closed socket stops serving stale rows.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { isRecord } from '@intafaced/contracts/guards';
import type { Loadable } from '../../data/types';
import { useLiveSocket, useRestartingClock, type OpenSocket } from '../../shared/live-socket';
import { LinkedDepth } from './depth';

export const BOOK_RECONNECT_MS = 2_000;
export const BOOK_QUIET_RESYNC_MS = 10_000;
const BOOK_KEEPALIVE_CHECK_MS = 5_000;

const bookStreamUrl = (): string => `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws/stream`;

export interface LiveBook {
  readonly symbol: string;
  readonly bids: [string, string][];
  readonly asks: [string, string][];
  readonly sequence: number;
  readonly timestamp: number;
}

export type BookIncoming =
  | { readonly kind: 'ack'; readonly ok: true; readonly marketId: string | null }
  | { readonly kind: 'ack'; readonly ok: false; readonly code: string }
  | { readonly kind: 'depth'; readonly market: string; readonly data: unknown }
  | { readonly kind: 'status'; readonly market: string; readonly code: string }
  | { readonly kind: 'other' };

/** One text frame from `/ws/stream` for the `book` channel. Malformed or unrelated frames return `other`. */
export function parseBookIncoming(text: string): BookIncoming {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { kind: 'other' };
  }
  if (!isRecord(body)) return { kind: 'other' };
  if (body.ch === 'book' && typeof body.market === 'string' && isRecord(body.data)) {
    const inner = body.data;
    if (inner.type === 'snapshot' || inner.type === 'delta') {
      return { kind: 'depth', market: body.market, data: inner };
    }
    if (inner.type === 'status' && typeof inner.code === 'string') {
      return { kind: 'status', market: body.market, code: inner.code };
    }
    return { kind: 'other' };
  }
  if (body.op === 'ack' && body.for === 'subscribe' && Array.isArray(body.results)) {
    const first = body.results[0];
    if (!isRecord(first)) return { kind: 'ack', ok: false, code: 'unavailable' };
    if (first.ok === true) return { kind: 'ack', ok: true, marketId: typeof first.market === 'string' ? first.market : null };
    return { kind: 'ack', ok: false, code: typeof first.code === 'string' ? first.code : 'unavailable' };
  }
  if (body.op === 'error') {
    return { kind: 'ack', ok: false, code: typeof body.code === 'string' ? body.code : 'unavailable' };
  }
  return { kind: 'other' };
}

interface SessionState {
  marketId: string | null;
  refused: boolean;
  depth: LinkedDepth | null;
  send: ((data: string) => void) | null;
  lastAcceptedAt: number | null;
  resyncSentAt: number | null;
}

interface HeldState {
  readonly start: object;
  readonly value: Loadable<LiveBook>;
}

const EMPTY_BOOK: Loadable<LiveBook> = { status: 'empty' };
const LOADING_BOOK: Loadable<LiveBook> = { status: 'loading' };

function requestResync(send: ((data: string) => void) | null, market: string): void {
  if (!send) return;
  try {
    send(JSON.stringify({ op: 'resync', id: 'book-resync', channels: [{ ch: 'book', market }] }));
  } catch {
    return;
  }
}

/**
 * Keeps one multiplexed `book` subscription for `symbol` on `/ws/stream`. Returns `empty` while `symbol` is `null`,
 * `ready` with live snapshot+delta state once accepted, `refused` when the market is unknown or halted, and `error`
 * (with `retry`) when the stream is down, unavailable or resyncing after a gap.
 */
export function useLiveBook(
  symbol: string | null,
  options?: {
    readonly open?: OpenSocket;
    readonly retryMs?: number;
    readonly quietResyncMs?: number;
  },
): Loadable<LiveBook> {
  const retryMs = options?.retryMs ?? BOOK_RECONNECT_MS;
  const quietResyncMs = options?.quietResyncMs ?? BOOK_QUIET_RESYNC_MS;
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const start = useMemo(() => ({ symbol, attempt }), [symbol, attempt]);
  const [held, setHeld] = useState<HeldState>(() => ({ start, value: symbol ? LOADING_BOOK : EMPTY_BOOK }));
  const sessionRef = useRef<SessionState>({
    marketId: null,
    refused: false,
    depth: null,
    send: null,
    lastAcceptedAt: null,
    resyncSentAt: null,
  });

  const markDown = useCallback(() => {
    const cur = sessionRef.current;
    cur.depth?.invalidate();
    cur.send = null;
    cur.lastAcceptedAt = null;
    setHeld({ start, value: { status: 'error', retry } });
  }, [start, retry]);

  const url = symbol !== null && (options?.open !== undefined || typeof WebSocket !== 'undefined') ? bookStreamUrl() : null;

  useLiveSocket(
    url,
    start,
    {
      admit: () => symbol !== null,
      open: (_connection, send) => {
        sessionRef.current = {
          marketId: null,
          refused: false,
          depth: null,
          send,
          lastAcceptedAt: null,
          resyncSentAt: null,
        };
        send(JSON.stringify({ op: 'subscribe', id: 'book', channels: [{ ch: 'book', market: symbol }] }));
      },
      message: (data) => {
        if (symbol === null) return;
        const incoming = parseBookIncoming(String(data));
        const cur = sessionRef.current;
        if (incoming.kind === 'ack') {
          if (incoming.ok) {
            cur.marketId = incoming.marketId;
            cur.depth = new LinkedDepth(incoming.marketId ?? symbol);
          } else {
            cur.refused = true;
            cur.depth?.invalidate();
            cur.lastAcceptedAt = null;
            setHeld({
              start,
              value: incoming.code === 'unknown_market' ? { status: 'refused', code: incoming.code } : { status: 'error', retry },
            });
          }
          return;
        }
        if (incoming.kind === 'status') {
          if (cur.refused || (cur.marketId !== null && incoming.market !== cur.marketId)) return;
          cur.depth?.invalidate();
          cur.depth = null;
          cur.lastAcceptedAt = null;
          setHeld({
            start,
            value: incoming.code === 'depth.engine_unavailable' ? { status: 'error', retry } : { status: 'refused', code: incoming.code },
          });
          return;
        }
        if (incoming.kind === 'depth') {
          if (cur.refused || (cur.marketId !== null && incoming.market !== cur.marketId)) return;
          const targetMarket = cur.marketId ?? incoming.market;
          if (!cur.depth || cur.depth.marketId !== targetMarket) cur.depth = new LinkedDepth(targetMarket);
          const now = Date.now();
          const verdict = cur.depth.receive(incoming.data, now);
          if (verdict === 'accepted') {
            const snap = cur.depth.read(now);
            cur.lastAcceptedAt = now;
            cur.resyncSentAt = null;
            setHeld({
              start,
              value: {
                status: 'ready',
                asOf: now,
                data: { symbol, bids: snap.bids, asks: snap.asks, sequence: snap.sequence, timestamp: now },
              },
            });
          } else if (verdict === 'gap' || verdict === 'invalid') {
            cur.lastAcceptedAt = null;
            setHeld({ start, value: { status: 'error', retry } });
            requestResync(cur.send, targetMarket);
          }
        }
      },
      error: markDown,
      reconnecting: markDown,
    },
    retryMs,
    options?.open,
  );

  useRestartingClock(
    {
      start: () => undefined,
      tick: () => {
        if (symbol === null) return;
        const cur = sessionRef.current;
        if (!cur.send || cur.refused || cur.marketId === null || cur.lastAcceptedAt === null) return;
        const now = Date.now();
        if (now - cur.lastAcceptedAt < quietResyncMs) return;
        if (cur.resyncSentAt !== null && now - cur.resyncSentAt < quietResyncMs) return;
        cur.resyncSentAt = now;
        requestResync(cur.send, cur.marketId);
      },
    },
    BOOK_KEEPALIVE_CHECK_MS,
    attempt,
  );

  if (symbol === null) return EMPTY_BOOK;
  return held.start === start ? held.value : LOADING_BOOK;
}
