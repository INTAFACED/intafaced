import type { Json } from '@intafaced/venue-hyperliquid/public-wire';
import { MarketReaderError } from './types.js';

/** The only place in this repository that may name the real exchange (held by tooling/ci/boundary-scan.mjs, rule R-host). */
const HOST = 'api.hyperliquid.xyz';
const INFO_URL = `https://${HOST}/info`;
const STREAM_URL = `wss://${HOST}/ws`;

const ANSWER_MS = 10_000;

const COIN = /^(?:[a-z][a-z0-9]{0,9}:)?[A-Za-z0-9]{1,20}$/;
const DEX = /^[a-z][a-z0-9]{0,9}$/;

/** External: the exchange's own candle lengths, in ms. */
const INTERVAL_MS: Readonly<Record<string, number>> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '1M': 2_678_400_000,
};

export type InfoRequest =
  | { readonly type: 'metaAndAssetCtxs'; readonly dex: string }
  | { readonly type: 'perpDexs' }
  /** What borrowing dollars costs there. */
  | { readonly type: 'borrowLendReserveState' }
  | {
      readonly type: 'candleSnapshot';
      readonly coin: string;
      readonly interval: string;
      readonly startMs: number;
      readonly endMs: number;
      /** Up to the moment it goes out, however long it waited for its turn. */
      readonly toNow?: true;
    }
  | { readonly type: 'l2Book'; readonly coin: string; readonly figures: number }
  | { readonly type: 'fundingHistory'; readonly coin: string; readonly startMs: number; readonly endMs: number };

export type Subscription =
  | { readonly type: 'l2'; readonly coin: string }
  | { readonly type: 'trades'; readonly coin: string }
  | { readonly type: 'activeAssetCtx'; readonly coin: string }
  | { readonly type: 'assetCtxs'; readonly dex: string }
  | { readonly type: 'fastAssetCtxs' };

export interface ReaderSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  /** External: the code and the words the exchange closed with; 1006 says that the line broke without any. */
  onclose: ((event?: { readonly code: number; readonly reason: string }) => void) | null;
  onerror: (() => void) | null;
}

export type ReaderFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; redirect: 'error'; signal: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  text(): Promise<string>;
}>;

const refused = (what: string) => new MarketReaderError('refused', what);

export function coinOf(value: unknown): string {
  if (typeof value !== 'string' || !COIN.test(value) || /^0x/i.test(value))
    throw refused(`not a market's name: ${String(value).slice(0, 60)}`);
  return value;
}

export function dexOf(value: unknown): string {
  if (typeof value !== 'string' || !DEX.test(value)) throw refused(`not a market list's name: ${String(value).slice(0, 60)}`);
  return value;
}

const ownOrDex = (value: string): string => (value === '' ? '' : dexOf(value));

export function intervalMsOf(interval: string): number {
  const ms = Object.hasOwn(INTERVAL_MS, interval) ? INTERVAL_MS[interval] : undefined;
  if (ms === undefined) throw refused(`not a candle length: ${String(interval).slice(0, 20)}`);
  return ms;
}

function timeOf(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw refused('a time must be whole milliseconds');
  return value;
}

/** External: the exchange joins the levels of a book at 2, 3 or 4 leading figures. */
function figuresOf(value: number): number {
  if (value !== 2 && value !== 3 && value !== 4) throw refused(`a wide book keeps 2, 3 or 4 figures, not ${String(value).slice(0, 20)}`);
  return value;
}

/** Writes each request field by field, so nothing a caller adds can travel with it. */
export function infoBody(request: InfoRequest): string {
  switch (request.type) {
    case 'metaAndAssetCtxs':
      return JSON.stringify({ type: 'metaAndAssetCtxs', dex: ownOrDex(request.dex) });
    case 'perpDexs':
      return JSON.stringify({ type: 'perpDexs' });
    case 'borrowLendReserveState':
      // Number 0 is the dollar, and nothing else is ever asked about.
      return JSON.stringify({ type: 'borrowLendReserveState', token: 0 });
    case 'candleSnapshot': {
      const { interval, startMs, endMs } = request;
      intervalMsOf(interval);
      const req = { coin: coinOf(request.coin), interval, startTime: timeOf(startMs), endTime: timeOf(endMs) };
      return JSON.stringify({ type: 'candleSnapshot', req });
    }
    case 'l2Book':
      return JSON.stringify({ type: 'l2Book', coin: coinOf(request.coin), nSigFigs: figuresOf(request.figures) });
    case 'fundingHistory': {
      const { startMs, endMs } = request;
      return JSON.stringify({ type: 'fundingHistory', coin: coinOf(request.coin), startTime: timeOf(startMs), endTime: timeOf(endMs) });
    }
    default:
      throw refused('the reader does not ask this');
  }
}

/** External: `l2` names its market `c`, `fastAssetCtxs` names none; the others name it `coin`. */
export function streamMessage(method: 'subscribe' | 'unsubscribe', wanted: Subscription): string {
  if (method !== 'subscribe' && method !== 'unsubscribe') throw refused('the reader does not send this');
  switch (wanted.type) {
    case 'l2':
      return JSON.stringify({ method, subscription: { type: 'l2', c: coinOf(wanted.coin) } });
    case 'trades':
      return JSON.stringify({ method, subscription: { type: 'trades', coin: coinOf(wanted.coin) } });
    case 'activeAssetCtx':
      return JSON.stringify({ method, subscription: { type: 'activeAssetCtx', coin: coinOf(wanted.coin) } });
    case 'assetCtxs':
      return JSON.stringify({ method, subscription: { type: 'assetCtxs', dex: ownOrDex(wanted.dex) } });
    case 'fastAssetCtxs':
      return JSON.stringify({ method, subscription: { type: 'fastAssetCtxs' } });
    default:
      throw refused('the reader does not subscribe to this');
  }
}

export const PING = JSON.stringify({ method: 'ping' });

export interface InfoAnswer {
  readonly status: number;
  readonly retryAfterMs: number | null;
  readonly answer: Json | undefined;
}

export async function askInfo(fetchImpl: ReaderFetch, request: InfoRequest, signal?: AbortSignal): Promise<InfoAnswer> {
  if (signal?.aborted) throw new MarketReaderError('aborted', `${request.type} was cancelled`);
  const body = infoBody(request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANSWER_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetchImpl(INFO_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await res.text();
    const seconds = Number(res.headers?.get('retry-after') ?? Number.NaN);
    const parsed: Json | undefined = res.ok ? JSON.parse(text) : undefined;
    return { status: res.status, retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null, answer: parsed };
  } catch (error) {
    if (signal?.aborted) throw new MarketReaderError('aborted', `${request.type} was cancelled`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function openStream(connect: (url: string) => ReaderSocket): ReaderSocket {
  return connect(STREAM_URL);
}

export const platformFetch: ReaderFetch = (url, init) => globalThis.fetch(url, init);

export function platformSocket(url: string): ReaderSocket {
  const ws = new globalThis.WebSocket(url);
  const socket: ReaderSocket = {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data });
  ws.onclose = ({ code, reason }) => socket.onclose?.({ code, reason });
  ws.onerror = () => socket.onerror?.();
  return socket;
}
