import type { Json, L2Book } from '@intafaced/venue-hyperliquid/public-wire';
import { PING, streamMessage, type ReaderSocket, type Subscription } from './door.js';
import type { MinuteBudget } from './pace.js';

const PING_MS = 4_000;
/** External: one address may send 2,000 messages a minute, whatever line they go over. */
const SENDS_PER_MINUTE = 1_200;
/**
 * External: the exchange takes in one message of a connection after another, about 65 a second (measured 27 Dec 2026). When all of a start went out at
 * once, a book somebody asked for a moment later came behind all of them, up to 7.6 seconds late. With no more than this unanswered it comes after half
 * a second, and the last of the start is there as soon as before.
 */
const MOST_UNANSWERED = 25;
/** One that is not answered by then no longer counts among them, whatever became of the others. */
const ANSWERS_MS = 1_000;
/** After this long no answer is waited for any more. */
const FORGOTTEN_MS = 10_000;

export interface Message {
  readonly method: 'subscribe' | 'unsubscribe';
  readonly wanted: Subscription;
  /** The later one has the higher number. */
  readonly no: number;
}

/** What `fastAssetCtxs` last said of a coin. */
interface QuickPrice {
  readonly mark: Json | undefined;
  readonly oracle: Json | undefined;
}

interface LineOptions {
  readonly socket: ReaderSocket;
  readonly nowMs: number;
  /** Shared by all lines, because the exchange counts by address. */
  readonly sends: MinuteBudget;
  readonly onSent: (message: Message, now: number) => void;
}

export const keyOf = (wanted: Subscription): string =>
  wanted.type === 'fastAssetCtxs' ? 'fastAssetCtxs' : `${wanted.type}:${wanted.type === 'assetCtxs' ? wanted.dex : wanted.coin}`;

/** The lists of prices and the books: with these a line carries every market. The rest can come over to it later. */
export const isFirst = ({ type }: Subscription): boolean => type !== 'activeAssetCtx' && type !== 'trades';

/** One connection to the exchange: what is asked for on it, what it has not answered yet, and what still waits to be sent. */
export class Line {
  readonly startedMs: number;
  open = false;
  openedMs: number;
  heardMs: number;
  movedMs: number;
  /** How many messages came over it. */
  messages = 0;
  readonly asked = new Map<string, Subscription>();
  /**
   * The books it was told to stop, each with the number of the last such message, until it has confirmed the request after that. What comes before is
   * still the old one.
   */
  readonly ending = new Map<string, number>();
  readonly pricesMs = new Map<string, number>();
  quickPricesBroken = false;
  readonly quickPrices = new Map<string, QuickPrice>();
  /** What it brought before it carried the markets: of each book the one that the line which carries it has got to, and all that came after that. */
  readonly ahead = {
    books: new Map<string, readonly L2Book[]>(),
    lists: new Map<string, { readonly ctxs: readonly Json[]; readonly atMs: number }>(),
  };
  private pingedMs: number;
  private lastNo = 0;
  /** The lists of prices and the books go before the rest. */
  private readonly queues: Readonly<Record<'first' | 'rest', Message[]>> = { first: [], rest: [] };
  /** Messages the exchange has not answered yet, the oldest first: it answers them in turn. */
  private sent: { readonly message: Message; readonly atMs: number }[] = [];

  constructor(private readonly options: LineOptions) {
    this.startedMs = this.openedMs = this.heardMs = this.movedMs = this.pingedMs = options.nowMs;
  }

  opened(now: number): void {
    this.open = true;
    this.openedMs = this.heardMs = this.movedMs = now;
  }

  ask(wanted: Subscription): void {
    if (this.asked.has(keyOf(wanted))) return;
    this.asked.set(keyOf(wanted), wanted);
    this.enqueue('subscribe', wanted);
  }

  /** False when it was not asked for here. */
  unask(wanted: Subscription): boolean {
    if (!this.asked.delete(keyOf(wanted))) return false;
    this.enqueue('unsubscribe', wanted);
    return true;
  }

  /** From the start: what comes before its own confirmation is still the old one. */
  askAgain(wanted: Subscription): void {
    this.enqueue('unsubscribe', wanted);
    this.enqueue('subscribe', wanted);
  }

  /** All messages about the same thing stand in the same queue, so they go out in the order they came. */
  private enqueue(method: Message['method'], wanted: Subscription): void {
    const no = (this.lastNo += 1);
    if (method === 'unsubscribe' && wanted.type === 'l2') this.ending.set(wanted.coin, no);
    this.queues[isFirst(wanted) ? 'first' : 'rest'].push({ method, wanted, no });
  }

  /** Nothing waits to be sent, and all that was sent is answered. */
  get settled(): boolean {
    return this.queues.first.length + this.queues.rest.length + this.sent.length === 0;
  }

  flush(now: number): void {
    if (!this.open) return;
    let unanswered = this.sent.filter(({ atMs }) => now - atMs < ANSWERS_MS).length;
    while (unanswered < MOST_UNANSWERED && this.options.sends.waitMs(1, SENDS_PER_MINUTE) === 0) {
      const message = this.queues.first.shift() ?? this.queues.rest.shift();
      if (message === undefined) return;
      this.send(streamMessage(message.method, message.wanted));
      this.sent.push({ message, atMs: now });
      unanswered += 1;
      this.options.onSent(message, now);
    }
  }

  /**
   * The exchange has taken in one of our messages. It answers them in turn, so an answer that isn't for the oldest one about the same thing came
   * twice. What it refuses it doesn't name: that one just ends by itself.
   */
  answered(payload: Json): Message | null {
    const said = messageIn(payload);
    const at = this.sent.findIndex(({ message }) => keyOf(message.wanted) === said?.key);
    const message = this.sent[at]?.message;
    if (message === undefined || message.method !== said?.method) return null;
    this.sent.splice(at, 1);
    const { method, wanted, no } = message;
    if (method === 'subscribe' && wanted.type === 'l2' && no > (this.ending.get(wanted.coin) ?? no)) this.ending.delete(wanted.coin);
    return message;
  }

  tick(now: number): void {
    if (!this.open) return;
    if (now - this.pingedMs >= PING_MS) {
      this.pingedMs = now;
      this.send(PING);
    }
    this.sent = this.sent.filter(({ atMs }) => now - atMs < FORGOTTEN_MS);
    this.flush(now);
  }

  /** The first message says it of every coin, and each later one of those that changed. */
  takeQuickPrices(pushed: { readonly [coin: string]: Json }): void {
    for (const [coin, raw] of Object.entries(pushed)) {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const known = this.quickPrices.get(coin);
      this.quickPrices.set(coin, { mark: raw.markPx ?? known?.mark, oracle: raw.oraclePx ?? known?.oracle });
    }
  }

  close(): void {
    const { socket } = this.options;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.onerror = () => {};
    try {
      socket.close();
    } catch {}
  }

  private send(message: string): void {
    this.options.sends.spend(1);
    this.options.socket.send(message);
  }
}

/** Which of our messages the exchange answers. */
function messageIn(payload: Json): { readonly method: Json | undefined; readonly key: string } | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const { method, subscription: of } = payload;
  if (of === null || typeof of !== 'object' || Array.isArray(of) || typeof of.type !== 'string') return null;
  const about = [of.c, of.coin, of.dex].find((name) => typeof name === 'string');
  return { method, key: about === undefined ? of.type : `${of.type}:${String(about)}` };
}
