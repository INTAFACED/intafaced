import { obj, type Json } from '@intafaced/venue-hyperliquid/wire-json';
import { AccountReaderError } from './types.js';

/** With the door of market-reader the only place that may name the real exchange (held by tooling/ci/boundary-scan.mjs, rule R-host). */
const HOST = 'api.hyperliquid.xyz';
const LINE_URL = `wss://${HOST}/ws`;

const ADDRESS = /^0x[0-9a-f]{40}$/;
const COIN = /^(?:[a-z][a-z0-9]{0,9}:)?[A-Za-z0-9]{1,20}$/;
const LIST = /^[a-z][a-z0-9]{0,9}$/;

/** External: the exchange's own candle lengths, in ms. */
export const CANDLE_MS = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
export type CandleLength = keyof typeof CANDLE_MS;
/** External: a book has twenty levels a side. Three digits in each price make them reach about four percent deep. */
const BOOK_DIGITS = 3;
/** External: one answer holds at most this many candles. */
export const CANDLES_PER_ANSWER = 5_000;

const ABOUT_ACCOUNT = {
  role: 'userRole',
  marginMode: 'userAbstraction',
  tradingKeys: 'extraAgents',
  coins: 'spotClearinghouseState',
  loans: 'borrowLendUserState',
  subAccounts: 'subAccounts',
} as const;

export type Question =
  | { readonly of: keyof typeof ABOUT_ACCOUNT; readonly address: string }
  | { readonly of: 'lists' | 'kinds' }
  | { readonly of: 'markets' | 'fullMarkets'; readonly list: string }
  | { readonly of: 'book'; readonly coin: string }
  | { readonly of: 'candles'; readonly coin: string; readonly length: CandleLength; readonly fromMs: number; readonly toMs: number };

export type Stream =
  | { readonly of: 'places' | 'orders' | 'slicedOrders' | 'fills'; readonly address: string }
  | { readonly of: 'price'; readonly coin: string };

/** External: what the exchange calls each stream, there and in what it sends back. */
const CHANNEL: Readonly<Record<Stream['of'], string>> = {
  places: 'allDexsClearinghouseState',
  orders: 'openOrders',
  slicedOrders: 'twapStates',
  fills: 'userFills',
  price: 'activeAssetCtx',
};

const refused = (what: string) => new AccountReaderError('refused', what);

/** An address as everybody may write it. The exchange answers for its lower-case form. */
export function addressOf(value: unknown): string {
  const address = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!ADDRESS.test(address)) throw refused('not an address: it is 0x and 40 characters from 0–9 and a–f');
  return address;
}

function coinOf(value: unknown): string {
  if (typeof value !== 'string' || !COIN.test(value) || /^0x/i.test(value)) throw refused('not a market’s name');
  return value;
}

/** The exchange's own list has no name. */
function listOf(value: unknown): { dex?: string } {
  if (value === '') return {};
  if (typeof value !== 'string' || !LIST.test(value)) throw refused('not a market list’s name');
  return { dex: value };
}

function timeOf(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw refused('a time must be whole milliseconds');
  return value;
}

/** Writes each question field by field, so nothing a caller adds can travel with it. */
function payloadOf(question: Question): { readonly [key: string]: Json } {
  switch (question.of) {
    case 'role':
    case 'marginMode':
    case 'tradingKeys':
    case 'coins':
    case 'loans':
    case 'subAccounts':
      return { type: ABOUT_ACCOUNT[question.of], user: addressOf(question.address) };
    case 'lists':
      return { type: 'perpDexs' };
    case 'kinds':
      return { type: 'perpConciseAnnotations' };
    case 'markets':
      return { type: 'metaAndAssetCtxs', ...listOf(question.list) };
    case 'fullMarkets':
      return { type: 'perpsAtOpenInterestCap', ...listOf(question.list) };
    case 'book':
      return { type: 'l2Book', coin: coinOf(question.coin), nSigFigs: BOOK_DIGITS };
    case 'candles': {
      const { length, fromMs, toMs } = question;
      if (!Object.hasOwn(CANDLE_MS, length)) throw refused('not a candle length');
      const req = { coin: coinOf(question.coin), interval: length, startTime: timeOf(fromMs), endTime: timeOf(toMs) };
      return { type: 'candleSnapshot', req };
    }
    default:
      throw refused('the reader does not ask this');
  }
}

/** The one way a question leaves. The line also carries signed requests of a second type, which nothing here can write. */
export const questionMessage = (id: number, question: Question): string =>
  JSON.stringify({ method: 'post', id: timeOf(id), request: { type: 'info', payload: payloadOf(question) } });

export function streamMessage(method: 'subscribe' | 'unsubscribe', stream: Stream): string {
  if (method !== 'subscribe' && method !== 'unsubscribe') throw refused('the reader does not send this');
  if (!Object.hasOwn(CHANNEL, stream.of)) throw refused('the reader does not listen to this');
  const type = CHANNEL[stream.of];
  if (stream.of === 'price') return JSON.stringify({ method, subscription: { type, coin: coinOf(stream.coin) } });
  const everyList = stream.of === 'orders' || stream.of === 'slicedOrders' ? { dex: 'ALL_DEXS' } : {};
  return JSON.stringify({ method, subscription: { type, user: addressOf(stream.address), ...everyList } });
}

export const PING = JSON.stringify({ method: 'ping' });

/** External: one internet address may spend 1,200 of these a minute. `rows` is the length of the answer, once it is there. */
export function weightOf(question: Question, rows?: number): number {
  if (question.of === 'coins' || question.of === 'book') return 2;
  if (question.of === 'role') return 60;
  if (question.of !== 'candles') return 20;
  const most = Math.min(CANDLES_PER_ANSWER, Math.ceil((question.toMs - question.fromMs + 1) / CANDLE_MS[question.length]));
  return 20 + Math.ceil((rows ?? most) / 60);
}

export type Message =
  | { readonly is: 'answer'; readonly id: number; readonly data: Json }
  | { readonly is: 'refusal'; readonly id: number; readonly tooOften: boolean; readonly words: string }
  /** Past its limit of messages the exchange drops what we sent, and doesn't say which. */
  | { readonly is: 'dropped' }
  | { readonly is: 'news'; readonly channel: string; readonly data: Json }
  | { readonly is: 'other' };

const OTHER: Message = { is: 'other' };

/** External: how the exchange packs what it sends. */
export function messageOf(text: string): Message {
  let raw: Json;
  try {
    raw = JSON.parse(text);
  } catch {
    return OTHER;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.channel !== 'string') return OTHER;
  const { channel, data = null } = raw;
  if (channel === 'error') return /per minute|too many|rate/i.test(String(data)) ? { is: 'dropped' } : OTHER;
  if (channel === 'pong') return OTHER;
  if (channel !== 'post') return { is: 'news', channel, data };
  const { id, response } = obj(data, 'an answer');
  if (typeof id !== 'number') return OTHER;
  const { type, payload = null } = obj(response, 'a response');
  if (type === 'info') return { is: 'answer', id, data: obj(payload, 'a payload').data ?? null };
  const words = String(payload).slice(0, 120);
  return { is: 'refusal', id, tooOften: /429|too many|rate/i.test(words), words };
}

/** Whether this news belongs to this stream. An answer that names another account is never taken for this one's. */
export function belongs(stream: Stream, channel: string, data: Json): boolean {
  if (CHANNEL[stream.of] !== channel || data === null || typeof data !== 'object' || Array.isArray(data)) return false;
  if (stream.of === 'price') return data.coin === stream.coin;
  return typeof data.user === 'string' && data.user.toLowerCase() === addressOf(stream.address);
}

/** The exchange repeats a subscription when it has taken it. */
export function confirms(stream: Stream, channel: string, data: Json): boolean {
  if (channel !== 'subscriptionResponse' || data === null || typeof data !== 'object' || Array.isArray(data)) return false;
  const { method, subscription } = data;
  if (method !== 'subscribe' || subscription === null || typeof subscription !== 'object' || Array.isArray(subscription)) return false;
  return subscription.type === CHANNEL[stream.of] && belongs(stream, CHANNEL[stream.of], subscription);
}

export interface LineSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
}

export const openSocket = (connect: (url: string) => LineSocket): LineSocket => connect(LINE_URL);

export function platformSocket(url: string): LineSocket {
  const ws = new globalThis.WebSocket(url);
  const socket: LineSocket = {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data });
  // A connection that fails also closes, and closing is what the line acts on.
  ws.onclose = () => socket.onclose?.();
  return socket;
}
