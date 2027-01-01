import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import { AddressReaderError } from './types.js';

/** With the doors of the other two readers the only place that may name the real exchange (tooling/ci/boundary-scan.mjs, rule R-host). */
const HOST = 'api.hyperliquid.xyz';
const INFO_URL = `https://${HOST}/info`;
const LINE_URL = `wss://${HOST}/ws`;

const ANSWER_MS = 5_000;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const DEX = /^[a-z][a-z0-9]{0,9}$/;
const COIN = /^(?:[a-z][a-z0-9]{0,9}:)?[A-Za-z0-9]{1,20}$/;

const ABOUT_ACCOUNT = {
  role: 'userRole',
  money: 'userAbstraction',
  state: 'clearinghouseState',
  spot: 'spotClearinghouseState',
  volume: 'userFees',
  total: 'portfolio',
  others: 'subAccounts',
  loans: 'borrowLendUserState',
  fills: 'userFills',
  slices: 'userTwapSliceFills',
  fillsWindow: 'userFillsByTime',
  slicesWindow: 'userTwapSliceFillsByTime',
  funding: 'userFunding',
  moves: 'userNonFundingLedgerUpdates',
  open: 'frontendOpenOrders',
  past: 'historicalOrders',
} as const;
/** A list that is asked from a moment on. */
export type Since = 'funding' | 'moves' | 'fillsWindow' | 'slicesWindow';
const ABOUT_ALL = { coins: 'spotMetaAndAssetCtxs', lists: 'allPerpMetas' } as const;

export type Question =
  | { readonly of: Exclude<keyof typeof ABOUT_ACCOUNT, Since | 'state' | 'open'>; readonly address: string }
  | { readonly of: 'state' | 'open'; readonly address: string; readonly dex?: string }
  | { readonly of: Since; readonly address: string; readonly sinceMs: number; readonly untilMs?: number }
  | { readonly of: keyof typeof ABOUT_ALL };

export type Stream =
  | { readonly of: 'about' | 'places' | 'coins' | 'orders' | 'sliced' | 'fills' | 'slices' | 'moves'; readonly address: string }
  | { readonly of: 'leverage'; readonly address: string; readonly coin: string };

/** What an account is asked about. The trades of a market are everybody's. */
export interface MarketStream {
  readonly of: 'trades';
  readonly coin: string;
}

/** External: what the exchange calls each stream, there and in what it sends back. */
const CHANNEL: Readonly<Record<Stream['of'], string>> = {
  about: 'webData3',
  places: 'allDexsClearinghouseState',
  coins: 'spotState',
  orders: 'openOrders',
  sliced: 'twapStates',
  leverage: 'activeAssetData',
  // Each begins with the newest lines the exchange still tells of, and then every new one comes by itself.
  fills: 'userFills',
  slices: 'userTwapSliceFills',
  moves: 'userNonFundingLedgerUpdates',
};

const STREAMS: readonly Stream['of'][] = ['about', 'places', 'coins', 'orders', 'sliced', 'leverage', 'fills', 'slices', 'moves'];
/** External: one internet address may listen to so many accounts at once. */
export const LISTENED_MOST = 10;

const refused = (what: string) => new AddressReaderError('refused', what);

/** What somebody pasted, as the exchange writes an address. Null: it is none. */
export function readAddress(typed: unknown): string | null {
  const address = typeof typed === 'string' ? typed.trim().toLowerCase() : '';
  return ADDRESS.test(address) ? address : null;
}

function addressOf(value: unknown): string {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw refused('not an address');
  return value;
}

/** Whether this is the name of a future. A pair of coins has another kind of name. */
export const isMarket = (name: string): boolean => COIN.test(name) && !/^0x/i.test(name);

function coinOf(value: unknown): string {
  if (typeof value !== 'string' || !isMarket(value)) throw refused('not a market’s name');
  return value;
}

function dexOf(value: unknown): string {
  if (typeof value !== 'string' || !DEX.test(value)) throw refused('not a market list’s name');
  return value;
}

function timeOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw refused('not a time');
  return value;
}

const spanOf = ({ sinceMs, untilMs }: { readonly sinceMs: number; readonly untilMs?: number }) => ({
  startTime: timeOf(sinceMs),
  ...(untilMs === undefined ? {} : { endTime: timeOf(untilMs) }),
});

/** Writes each question field by field, so nothing a caller adds can travel with it. */
export function questionBody(question: Question): string {
  if ('address' in question && Object.hasOwn(ABOUT_ACCOUNT, question.of)) {
    // One order that was filled by many others at the same moment is one line, so the same answer reaches much further back.
    const more =
      question.of === 'fills'
        ? { aggregateByTime: true }
        : question.of === 'fillsWindow'
          ? { ...spanOf(question), aggregateByTime: true }
          : question.of === 'state' || question.of === 'open'
            ? question.dex !== undefined && question.dex !== ''
              ? { dex: dexOf(question.dex) }
              : {}
            : 'sinceMs' in question
              ? spanOf(question)
              : {};
    return JSON.stringify({ type: ABOUT_ACCOUNT[question.of], user: addressOf(question.address), ...more });
  }
  if (question.of === 'coins' || question.of === 'lists') return JSON.stringify({ type: ABOUT_ALL[question.of] });
  throw refused('the reader does not ask this');
}

/** External: one internet address may spend 1,200 of these a minute. */
export const weightOf = ({ of }: Question): number => (of === 'role' ? 60 : of === 'state' || of === 'spot' ? 2 : 20);
/** External: how many lines one answer of these holds at most. A full one says that there is more. */
export const LINES_MOST = {
  fills: 2_000,
  slices: 2_000,
  fillsWindow: 2_000,
  slicesWindow: 2_000,
  funding: 500,
  moves: 500,
  past: 2_000,
} as const;
/** External: such an answer costs one more for every twenty lines, which is known only once it is there. */
export const LINES_FOR_ONE = 20;
/** The most the lines of an answer can cost on top of the question. */
export const linesWeight = ({ of }: Question): number => (new Map<string, number>(Object.entries(LINES_MOST)).get(of) ?? 0) / LINES_FOR_ONE;

export function streamMessage(method: 'subscribe' | 'unsubscribe', stream: Stream): string {
  if (method !== 'subscribe' && method !== 'unsubscribe') throw refused('the reader does not send this');
  if (!Object.hasOwn(CHANNEL, stream.of)) throw refused('the reader does not listen to this');
  const more =
    stream.of === 'leverage'
      ? { coin: coinOf(stream.coin) }
      : stream.of === 'orders' || stream.of === 'sliced'
        ? { dex: 'ALL_DEXS' }
        : // As it is asked for later, so that the same trade has the same number and the same size in both.
          stream.of === 'fills'
          ? { aggregateByTime: true }
          : {};
  return JSON.stringify({ method, subscription: { type: CHANNEL[stream.of], user: addressOf(stream.address), ...more } });
}

export const marketMessage = (method: 'subscribe' | 'unsubscribe', { coin }: MarketStream): string => {
  if (method !== 'subscribe' && method !== 'unsubscribe') throw refused('the reader does not send this');
  return JSON.stringify({ method, subscription: { type: 'trades', coin: coinOf(coin) } });
};

/** The two sides of every trade in a message of a market. Public, like all here. */
export function tradersOf(text: unknown): readonly string[] {
  try {
    const { channel, data } = JSON.parse(String(text));
    if (channel !== 'trades' || !Array.isArray(data)) return [];
    return data.flatMap(({ users }) => (Array.isArray(users) ? users.map(readAddress) : [])).filter((one) => one !== null);
  } catch {
    return [];
  }
}

export type AccountNews = { readonly address: string; readonly of: Stream['of']; readonly data: Json };

/** What the exchange says about an account, or null for all else it sends. */
export function newsOf(text: unknown): AccountNews | null {
  let raw: Json;
  try {
    raw = JSON.parse(String(text));
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { channel, data } = raw;
  const of = STREAMS.find((name) => CHANNEL[name] === channel);
  if (!of || data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  const { user, userState } = data;
  // One of the streams names the account a step further in.
  const whose = userState !== null && typeof userState === 'object' && !Array.isArray(userState) ? userState.user : user;
  return typeof whose === 'string' ? { address: whose.toLowerCase(), of, data } : null;
}

export type AddressFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; redirect: 'error'; signal: AbortSignal },
) => Promise<{ readonly ok: boolean; readonly status: number; text(): Promise<string> }>;

export async function ask(
  fetchImpl: AddressFetch,
  question: Question,
  opts?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
): Promise<{ readonly status: number; readonly answer: Json | undefined }> {
  if (opts?.signal?.aborted) throw new AddressReaderError('aborted', `${question.of} was cancelled`);
  const timeout = AbortSignal.timeout(opts?.timeoutMs ?? ANSWER_MS);
  const signal = opts?.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
  const res = await fetchImpl(INFO_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: questionBody(question),
    redirect: 'error',
    signal,
  });
  const text = await res.text();
  return { status: res.status, answer: res.ok ? JSON.parse(text) : undefined };
}

export interface AddressSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
}

export const openLine = (connect: (url: string) => AddressSocket): AddressSocket => connect(LINE_URL);

export const platformFetch: AddressFetch = (url, init) => globalThis.fetch(url, init);

export function platformSocket(url: string): AddressSocket {
  const ws = new globalThis.WebSocket(url);
  const socket: AddressSocket = {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data });
  // A connection that fails also closes, and closing is what the reader acts on.
  ws.onclose = () => socket.onclose?.();
  return socket;
}
