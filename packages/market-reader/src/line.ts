import type { Json } from '@intafaced/venue-hyperliquid/public-wire';
import { PING, streamMessage, type ReaderSocket, type Subscription } from './door.js';
import { quickMarkOf } from './listing.js';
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
/** What was never answered was refused, because the address was full. It is asked for again late in each minute, until there is room. */
const REFUSED_AGAIN_MS = 52_000;
const MINUTE_MS = 60_000;

/** Whatever one connection says, another one has said by then. External: two of twelve were never more than 0.3 seconds apart (28 Dec 2026). */
export const SEEN_BY_BOTH_MS = 5_000;
/** So far back the quick prices are kept, to compare what two lines have said. */
const QUICK_KEPT_MS = 40_000;

/** One message of the quick prices. */
export interface QuickPrices {
  readonly atMs: number;
  /** Which message of its connection it was. */
  readonly place: number;
  readonly marks: readonly (readonly [coin: string, mark: string])[];
  /** The same marks in one text, whatever order they came in. */
  readonly text: string;
}

export interface Message {
  readonly method: 'subscribe' | 'unsubscribe';
  readonly wanted: Subscription;
  /** The later one has the higher number. */
  readonly no: number;
}

interface Sent {
  readonly message: Message;
  readonly atMs: number;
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

/** The lists and the quick prices name every market, so they change to another line at one moment. The rest goes over one by one. */
export const isFirst = ({ type }: Subscription): boolean => type === 'assetCtxs' || type === 'fastAssetCtxs';

/** One connection to the exchange: what is asked for on it, what it has not answered yet, and what still waits to be sent. */
export class Line {
  readonly startedMs: number;
  open = false;
  openedMs: number;
  heardMs: number;
  readonly asked = new Map<string, Subscription>();
  /**
   * The books it was told to stop, each with the number of the last such message, until it has confirmed the request after that. What comes before is
   * still the old one.
   */
  readonly ending = new Map<string, number>();
  readonly pricesMs = new Map<string, number>();
  quickPricesBroken = false;
  /** What the quick prices last said of each coin, and when they last came. */
  readonly marks = new Map<string, string>();
  marksMs: number;
  /** When its first quick prices came, which name every market. Null: not yet. */
  firstMarksMs: number | null = null;
  /** The quick prices after the first ones, the oldest first, and how many of them there ever were. */
  quick: readonly QuickPrices[] = [];
  quickCount = 0;
  /** How many messages have come over it. */
  heard = 0;
  /** The newest list of each kind that came before it carried the markets. */
  readonly lists = new Map<string, { readonly ctxs: readonly Json[]; readonly atMs: number }>();
  private pingedMs: number;
  private lastNo = 0;
  /** The lists of prices and the books go before the rest. */
  private readonly queues: Readonly<Record<'first' | 'rest', Message[]>> = { first: [], rest: [] };
  /** Messages the exchange has not answered yet, the oldest first: it answers them in turn. */
  private sent: readonly Sent[] = [];
  /** What the exchange refused. A book has its own way of being asked for again. */
  private refused: readonly Sent[] = [];
  private asksAgain = false;

  constructor(private readonly options: LineOptions) {
    this.startedMs = this.openedMs = this.heardMs = this.marksMs = this.pingedMs = options.nowMs;
  }

  opened(now: number): void {
    this.open = true;
    this.openedMs = this.heardMs = this.marksMs = now;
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
    this.asked.set(keyOf(wanted), wanted);
    this.enqueue('unsubscribe', wanted);
    this.enqueue('subscribe', wanted);
  }

  /** All messages about the same thing stand in the same queue, so they go out in the order they came. */
  private enqueue(method: Message['method'], wanted: Subscription): void {
    const no = (this.lastNo += 1);
    if (method === 'unsubscribe' && wanted.type === 'l2') this.ending.set(wanted.coin, no);
    this.queues[isFirst(wanted) || wanted.type === 'l2' ? 'first' : 'rest'].push({ method, wanted, no });
  }

  flush(now: number): void {
    if (!this.open) return;
    let unanswered = this.sent.filter(({ atMs }) => now - atMs < ANSWERS_MS).length;
    while (unanswered < MOST_UNANSWERED && this.options.sends.waitMs(1, SENDS_PER_MINUTE) === 0) {
      const message = this.queues.first.shift() ?? this.queues.rest.shift();
      if (message === undefined) return;
      this.send(streamMessage(message.method, message.wanted));
      this.sent = [...this.sent, { message, atMs: now }];
      unanswered += 1;
      this.options.onSent(message, now);
    }
  }

  /** The exchange has refused something, without a name: all that it hasn't answered by the next tick, when what was stopped has made room. */
  askUnansweredAgain(): void {
    this.asksAgain = true;
  }

  /** It is still wanted, and there is no answer to it. */
  private readonly isOpen = ({ message: { method, wanted } }: Sent): boolean =>
    method === 'subscribe' && this.asked.get(keyOf(wanted)) === wanted;

  /** How many it was told to stop and has not confirmed yet. */
  get stopping(): number {
    return [...this.queues.first, ...this.queues.rest, ...this.sent.map(({ message }) => message)].filter(
      ({ method }) => method === 'unsubscribe',
    ).length;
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
    this.sent = this.sent.toSpliced(at, 1);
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
    if (this.asksAgain) {
      const again = this.sent.filter(this.isOpen);
      this.sent = this.sent.filter((one) => !again.includes(one));
      for (const { message } of again) this.enqueue('subscribe', message.wanted);
      this.asksAgain = false;
    }
    const old = this.sent.filter(({ atMs }) => now - atMs >= FORGOTTEN_MS);
    this.sent = this.sent.filter(({ atMs }) => now - atMs < FORGOTTEN_MS);
    this.refused = [...this.refused, ...old.filter(({ message }) => message.wanted.type !== 'l2')].filter(this.isOpen);
    if (now % MINUTE_MS >= REFUSED_AGAIN_MS) {
      for (const { message } of this.refused) this.enqueue('subscribe', message.wanted);
      this.refused = [];
    }
    this.flush(now);
  }

  /** The first message says it of every coin, and each later one of those that changed. */
  takeMarks(pushed: { readonly [coin: string]: Json }, now: number): QuickPrices['marks'] {
    this.marksMs = now;
    const marks = Object.entries(pushed).flatMap(([coin, raw]): [string, string][] => {
      const mark = quickMarkOf(raw);
      return mark === null ? [] : [[coin, mark]];
    });
    for (const [coin, mark] of marks) this.marks.set(coin, mark);
    if (marks.length === 0) return marks;
    if (this.firstMarksMs === null) this.firstMarksMs = now;
    else {
      const text = marks.map(([coin, mark]) => `${coin} ${mark}`).sort();
      const kept = this.quick.filter(({ atMs }) => now - atMs < QUICK_KEPT_MS);
      this.quick = [...kept, { atMs: now, place: this.heard, marks, text: text.join() }];
      this.quickCount += 1;
    }
    return marks;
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

type Said = Pick<Line, 'quick' | 'quickCount' | 'firstMarksMs' | 'quickPricesBroken'>;

/**
 * What `next` has said of the marks and `line` has not yet, so that nothing is left out and nothing told twice when `next` takes over now. Null: it is
 * behind, or that can't be told yet. A mark carries no time, and one that goes there and back looks as if nothing had happened, so the messages are laid
 * beside each other. External: after its first one every connection says the same ones in the same order (2,907 over 11 connections, 28 Dec 2026).
 */
export function stillToTell(line: Said, next: Said, now: number): readonly QuickPrices[] | null {
  const { firstMarksMs, quick: will } = next;
  if (firstMarksMs === null || now - firstMarksMs < SEEN_BY_BOTH_MS || line.quickPricesBroken || next.quickPricesBroken) return null;
  const said = line.quick.filter(({ atMs }) => atMs > firstMarksMs - SEEN_BY_BOTH_MS);
  /** `from`: how many of them the first message of `next` holds already. */
  const fits = (from: number): boolean => {
    const both = Math.min(said.length - from, will.length);
    const alone = will[both] ?? said[from + both];
    const before = said[from - 1];
    return (
      said.slice(from, from + both).every(({ text }, at) => text === will[at]?.text) &&
      (alone === undefined || now - alone.atMs < SEEN_BY_BOTH_MS) &&
      (before === undefined || before.atMs < firstMarksMs + SEEN_BY_BOTH_MS)
    );
  };
  const [from, other] = Array.from({ length: said.length + 1 }, (_, at) => at).filter(fits);
  if (from === undefined || other !== undefined || said.length - from > will.length) return null;
  return will.slice(said.length - from);
}

/**
 * The same any time later. `apart`: how many more messages `next` has counted when both have said the same. Without quick prices, or should one ever have
 * said something else than the other, there is nothing to go by: then the next prices of any kind bring the mark.
 */
export function saidSince(line: Said, next: Said, apart: number): readonly QuickPrices[] | null {
  if (line.quickPricesBroken || next.quickPricesBroken) return [];
  const more = next.quickCount - line.quickCount - apart;
  if (more < 0) return null;
  const both = next.quick.length - more;
  return line.quick.at(-1)?.text === next.quick[both - 1]?.text ? next.quick.slice(both) : [];
}

/** Which of our messages the exchange answers. */
function messageIn(payload: Json): { readonly method: Json | undefined; readonly key: string } | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const { method, subscription: of } = payload;
  if (of === null || typeof of !== 'object' || Array.isArray(of) || typeof of.type !== 'string') return null;
  const about = [of.c, of.coin, of.dex].find((name) => typeof name === 'string');
  return { method, key: about === undefined ? of.type : `${of.type}:${String(about)}` };
}
