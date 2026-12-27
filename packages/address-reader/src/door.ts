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
  fills: 'userFills',
  slices: 'userTwapSliceFills',
  fillsWindow: 'userFillsByTime',
  slicesWindow: 'userTwapSliceFillsByTime',
  funding: 'userFunding',
  moves: 'userNonFundingLedgerUpdates',
} as const;
/** A list that is asked from a moment on. */
export type Since = 'funding' | 'moves' | 'fillsWindow' | 'slicesWindow';
const ABOUT_ALL = { coins: 'spotMetaAndAssetCtxs', lists: 'allPerpMetas' } as const;

export type Question =
  | { readonly of: Exclude<keyof typeof ABOUT_ACCOUNT, Since | 'state'>; readonly address: string }
  | { readonly of: 'state'; readonly address: string; readonly dex?: string }
  | { readonly of: Since; readonly address: string; readonly sinceMs: number; readonly untilMs?: number }
  | { readonly of: keyof typeof ABOUT_ALL };

export type Stream =
  | { readonly of: 'about' | 'places' | 'coins' | 'orders' | 'sliced' | 'fills' | 'slices' | 'paid'; readonly address: string }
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
  fills: 'userFills',
  slices: 'userTwapSliceFills',
  paid: 'userFundings',
};

const STREAMS: readonly Stream['of'][] = ['about', 'places', 'coins', 'orders', 'sliced', 'leverage', 'fills', 'slices', 'paid'];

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
          : question.of === 'state'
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
} as const;
/** External: such an answer costs one more for every twenty lines, which is known only once it is there. */
export const LINES_FOR_ONE = 20;

export function streamMessage(method: 'subscribe' | 'unsubscribe', stream: Stream): string {
  if (method !== 'subscribe' && method !== 'unsubscribe') throw refused('the reader does not send this');
  if (!Object.hasOwn(CHANNEL, stream.of)) throw refused('the reader does not listen to this');
  const more =
    stream.of === 'leverage'
      ? { coin: coinOf(stream.coin) }
      : stream.of === 'orders' || stream.of === 'sliced'
        ? { dex: 'ALL_DEXS' }
        : stream.of === 'fills'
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

const x10: any = ((globalThis as any).x10 ??= { a: [], m: [], w: [] });
const x10say = (text: string) => console.warn(`x10 ${new Date().toISOString().slice(14, 23)} ${text}`);
const x10minute = (list: any[]) => {
  while (list.length && list[0][0] < Date.now() - 60_000) list.shift();
  return list.reduce((sum: number, one: any) => sum + one[1], 0);
};
x10.every ??= setInterval(() => x10say(`sent account ${x10minute(x10.a)} market ${x10minute(x10.m)} weight ${x10minute(x10.w)}`), 5_000).unref();
const x10told = (who: string, data: unknown) => {
  if (typeof data === 'string' && data.startsWith('{"channel":"error"')) x10say(`${who} refused ${data.slice(0, 220)}`);
};
const x10asked = async (who: string, init: any, answer: Promise<any>) => {
  const { type } = JSON.parse(init.body);
  const few = ['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus'];
  const entry = [Date.now(), few.includes(type) ? 2 : type === 'userRole' ? 60 : 20];
  x10.w.push(entry);
  const res = await answer;
  if (!res.ok) x10say(`${who} ${type} got ${res.status}, weight ${x10minute(x10.w)}, sent ${x10minute(x10.a)}+${x10minute(x10.m)}`);
  const text = await res.text();
  const lines = res.ok && text.startsWith('[') ? JSON.parse(text).length : 0;
  if (['recentTrades', 'historicalOrders', 'userFills', 'userFillsByTime', 'fundingHistory', 'userFunding', 'userNonFundingLedgerUpdates', 'userTwapSliceFills', 'userTwapSliceFillsByTime'].includes(type)) entry[1]! += Math.ceil(lines / 20);
  if (type === 'candleSnapshot') entry[1]! += Math.ceil(lines / 60);
  return { ok: res.ok, status: res.status, headers: res.headers, text: async () => text };
};
export const platformFetch: AddressFetch = (url, init) => x10asked('address-reader', init, globalThis.fetch(url, init));

export function platformSocket(url: string): AddressSocket {
  const ws = new globalThis.WebSocket(url);
  const socket: AddressSocket = {
    send: (data) => {
      x10.a.push([Date.now(), 1]);
      ws.send(data);
    },
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => {
    x10told('address-reader', event.data);
    socket.onmessage?.({ data: event.data });
  };
  // A connection that fails also closes, and closing is what the reader acts on.
  ws.onclose = () => socket.onclose?.();
  return socket;
}
