import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import {
  PING,
  belongs,
  confirms,
  messageOf,
  openSocket,
  platformSocket,
  questionMessage,
  streamMessage,
  weightOf,
  type LineSocket,
  type Question,
  type Stream,
} from './door.js';
import { AccountReaderError } from './types.js';

/** External: the exchange allows one internet address 1,200 a minute, and an office or a home shares one. */
const PER_MINUTE = 1_000;
/** What can wait leaves room for the next address somebody pastes. */
const LATER_PER_MINUTE = 600;
const MINUTE_MS = 60_000;
const ANSWER_MS = 12_000;
const BEAT_MS = 15_000;
/** No line that works says nothing for so long: each ping is answered. With the beat, one that died is noticed after 45 seconds at the most. */
const SILENCE_MS = 30_000;
const DROPPED_MS = 4_000;
/** A connection that takes longer to open is given up for a new one. */
const OPENS_WITHIN_MS = 6_000;
const BACK_MS = [500, 2_000, 5_000, 15_000, 30_000];
const TOO_OFTEN_MS = [10_000, 30_000, 60_000];
const MOST_TRIES = 3;

/** For somebody who looks once and closes again, and looks often: what is known already, and how much may still be asked. */
export interface LineThrift {
  /** An answer from before that still counts. Undefined: ask. */
  known(question: Question): Json | undefined;
  answered(question: Question, answer: Json): void;
  /** Counts what a question costs. False: it isn't asked now, and nobody waits for it. */
  spend(weight: number): boolean;
  /** The exchange itself said that too much was asked. Nothing is asked again on this line. */
  busy(): void;
}
export interface LineOptions {
  readonly connect?: (url: string) => LineSocket;
  readonly clock?: () => number;
  readonly thrift?: LineThrift;
}

interface Waiting {
  readonly question: Question;
  readonly later: boolean;
  /** The order they were asked in. It holds also after a refusal. */
  readonly turn: number;
  readonly done: (answer: Json) => void;
  readonly fail: (why: AccountReaderError) => void;
  tries: number;
}
interface Spent {
  readonly atMs: number;
  weight: number;
}
interface Listening {
  readonly stream: Stream;
  readonly ears: Set<(data: Json) => void>;
  /** The exchange confirmed it on this connection. */
  heard: boolean;
  /** It was asked for from its beginning, and the exchange hasn't confirmed that yet. */
  renewing: boolean;
}

const longer = (waits: readonly number[], place: number): number => waits[Math.min(place, waits.length - 1)] ?? MINUTE_MS;

/** One connection for questions and streams alike. It carries no key, no cookie and no name. */
export class Line {
  private readonly connect: (url: string) => LineSocket;
  private readonly clock: () => number;
  private readonly thrift: LineThrift | undefined;
  private stopped = false;
  private socket: LineSocket | null = null;
  private up = false;
  private shut = false;
  private falls = 0;
  private lastHeardMs = 0;
  private pausedUntilMs = 0;
  /** After a refusal one question goes ahead, and the others follow when it is answered. */
  private careful = false;
  private lastId = 0;
  private turns = 0;
  private queue: Waiting[] = [];
  private spent: Spent[] = [];
  private readonly out = new Map<number, { waiting: Waiting; cost: Spent; timeout: ReturnType<typeof setTimeout> }>();
  private readonly streams = new Map<string, Listening>();
  private readonly upEars = new Set<(up: boolean) => void>();
  private pumping: ReturnType<typeof setTimeout> | undefined;
  private returning: ReturnType<typeof setTimeout> | undefined;
  private opening: ReturnType<typeof setTimeout> | undefined;
  private resending: ReturnType<typeof setTimeout> | undefined;
  private readonly beat: ReturnType<typeof setInterval>;

  constructor(options: LineOptions = {}) {
    this.connect = options.connect ?? platformSocket;
    this.clock = options.clock ?? Date.now;
    this.thrift = options.thrift;
    this.beat = setInterval(() => this.listen(), BEAT_MS);
    this.open();
  }

  get isUp(): boolean {
    return this.up;
  }

  /** `later`: everything somebody is waiting for goes first. */
  ask(question: Question, later = false): Promise<Json> {
    if (this.shut) return Promise.reject(new AccountReaderError('closed', 'the reader is closed'));
    return new Promise<Json>((done, fail) => {
      // Refuses a wrong address or market here, before anything is sent.
      questionMessage(0, question);
      const known = this.thrift?.known(question);
      if (known !== undefined) return done(known);
      this.queue.push({ question, later, turn: ++this.turns, done, fail, tries: 0 });
      this.pump();
    });
  }

  hear(stream: Stream, onData: (data: Json) => void): () => void {
    const key = streamMessage('subscribe', stream);
    let listening = this.streams.get(key);
    if (listening === undefined) {
      listening = { stream, ears: new Set(), heard: false, renewing: false };
      this.streams.set(key, listening);
      if (this.up) this.socket?.send(key);
    }
    const mine = listening;
    mine.ears.add(onData);
    return () => {
      mine.ears.delete(onData);
      if (mine.ears.size > 0 || this.streams.get(key) !== mine) return;
      this.streams.delete(key);
      if (this.up) this.socket?.send(streamMessage('unsubscribe', stream));
    };
  }

  /** Asks for a stream from its beginning: the exchange shows all of it after each subscription. That costs none of the 1,200. */
  renew(stream: Stream): void {
    const key = streamMessage('subscribe', stream);
    const listening = this.streams.get(key);
    if (!this.up || listening === undefined) return;
    listening.heard = false;
    listening.renewing = true;
    this.socket?.send(streamMessage('unsubscribe', stream));
    this.socket?.send(key);
  }

  /** Called with false when the connection is lost, and with true when it is back. */
  onUp(ear: (up: boolean) => void): () => void {
    this.upEars.add(ear);
    return () => {
      this.upEars.delete(ear);
    };
  }

  close(): void {
    this.shut = true;
    clearInterval(this.beat);
    for (const timer of [this.pumping, this.returning, this.opening, this.resending]) clearTimeout(timer);
    const closed = new AccountReaderError('closed', 'the reader is closed');
    for (const { timeout, waiting } of this.out.values()) {
      clearTimeout(timeout);
      waiting.fail(closed);
    }
    for (const waiting of this.queue) waiting.fail(closed);
    this.out.clear();
    this.queue = [];
    this.streams.clear();
    const { socket } = this;
    this.socket = null;
    this.up = false;
    socket?.close();
  }

  private open(): void {
    if (this.shut || this.socket !== null) return;
    const mine = openSocket(this.connect);
    this.socket = mine;
    this.opening = setTimeout(() => {
      this.lost();
      mine.close();
    }, OPENS_WITHIN_MS);
    mine.onopen = () => {
      if (this.socket !== mine) return;
      clearTimeout(this.opening);
      this.up = true;
      this.falls = 0;
      this.lastHeardMs = this.clock();
      for (const listening of this.streams.values()) listening.renewing = false;
      this.subscribe(() => true);
      for (const ear of this.upEars) ear(true);
      this.pump();
    };
    mine.onmessage = ({ data }) => {
      if (this.socket !== mine) return;
      const now = this.clock();
      // This computer slept. What waited meanwhile comes all at once now and is as old as the sleep, so a new line reads everything again.
      if (now - this.lastHeardMs > SILENCE_MS) {
        this.lost();
        mine.close();
        return;
      }
      this.lastHeardMs = now;
      this.read(String(data));
    };
    mine.onclose = () => {
      if (this.socket === mine) this.lost();
    };
  }

  private subscribe(which: (listening: Listening) => boolean): void {
    for (const [key, listening] of this.streams) {
      if (!which(listening)) continue;
      listening.heard = false;
      this.socket?.send(key);
    }
  }

  private lost(): void {
    const was = this.up;
    clearTimeout(this.opening);
    this.socket = null;
    this.up = false;
    for (const [id, { waiting, timeout }] of this.out) {
      clearTimeout(timeout);
      this.out.delete(id);
      this.again(waiting, new AccountReaderError('down', 'the exchange can’t be reached'));
    }
    if (was) for (const ear of this.upEars) ear(false);
    if (this.shut) return;
    this.falls += 1;
    // Nobody waits for ever on an exchange that can't be reached.
    if (this.falls >= MOST_TRIES)
      for (const waiting of this.queue.splice(0)) waiting.fail(new AccountReaderError('down', 'the exchange can’t be reached'));
    this.returning = setTimeout(() => this.open(), longer(BACK_MS, this.falls - 1));
  }

  private again(waiting: Waiting, why: AccountReaderError): void {
    waiting.tries += 1;
    if (waiting.tries > MOST_TRIES) waiting.fail(why);
    else this.queue.push(waiting);
  }

  private read(text: string): void {
    const message = messageOf(text);
    switch (message.is) {
      case 'answer':
      case 'refusal': {
        const asked = this.out.get(message.id);
        if (asked === undefined) return;
        clearTimeout(asked.timeout);
        this.out.delete(message.id);
        if (message.is === 'answer') {
          this.careful = false;
          if (Array.isArray(message.data)) asked.cost.weight = weightOf(asked.waiting.question, message.data.length);
          this.thrift?.answered(asked.waiting.question, message.data);
          asked.waiting.done(message.data);
        } else if (message.tooOften && this.thrift !== undefined) {
          this.stop();
          asked.waiting.fail(new AccountReaderError('busy', 'the exchange is busy'));
        } else if (message.tooOften) {
          this.careful = true;
          this.pausedUntilMs = this.clock() + longer(TOO_OFTEN_MS, asked.waiting.tries);
          this.again(asked.waiting, new AccountReaderError('busy', 'the exchange is busy'));
        } else asked.waiting.fail(new AccountReaderError('refused', message.words));
        this.pump();
        return;
      }
      case 'dropped':
        if (this.thrift !== undefined) return this.stop();
        this.pausedUntilMs = Math.max(this.pausedUntilMs, this.clock() + DROPPED_MS);
        this.resending ??= setTimeout(() => {
          this.resending = undefined;
          if (this.up) this.subscribe(({ heard }) => !heard);
          this.pump();
        }, DROPPED_MS);
        return;
      case 'news':
        for (const listening of this.streams.values()) {
          if (confirms(listening.stream, message.channel, message.data)) {
            listening.heard = true;
            listening.renewing = false;
          }
          // What was on its way before the exchange confirms may be older than the question.
          if (listening.renewing || !belongs(listening.stream, message.channel, message.data)) continue;
          listening.heard = true;
          for (const ear of listening.ears) ear(message.data);
        }
        return;
      default:
    }
  }

  /** After its first refusal a thrifty line asks nothing more. */
  private stop(): void {
    this.stopped = true;
    this.thrift?.busy();
    for (const waiting of this.queue.splice(0)) waiting.fail(new AccountReaderError('busy', 'the exchange is busy'));
  }

  private pump(): void {
    clearTimeout(this.pumping);
    while (!this.shut && this.up) {
      this.queue.sort((a, b) => Number(a.later) - Number(b.later) || a.turn - b.turn);
      const [next] = this.queue;
      if (next === undefined) return;
      const now = this.clock();
      this.spent = this.spent.filter(({ atMs }) => now - atMs <= MINUTE_MS);
      if (now < this.pausedUntilMs) return this.pumpIn(this.pausedUntilMs - now);
      // Its answer pumps again.
      if (this.careful && this.out.size > 0) return;
      const used = this.spent.reduce((sum, { weight }) => sum + weight, 0);
      const cost: Spent = { atMs: now, weight: weightOf(next.question) };
      if (used > 0 && used + cost.weight > (next.later ? LATER_PER_MINUTE : PER_MINUTE))
        return this.pumpIn(Math.min(Math.max(250, MINUTE_MS - (now - (this.spent[0]?.atMs ?? now))), 5_000));
      this.queue.shift();
      if (this.stopped || this.thrift?.spend(cost.weight) === false) {
        next.fail(new AccountReaderError('busy', 'enough was asked for now'));
        continue;
      }
      this.spent.push(cost);
      const id = ++this.lastId;
      const timeout = setTimeout(() => {
        this.out.delete(id);
        this.again(next, new AccountReaderError('down', 'the exchange doesn’t answer'));
        this.pump();
      }, ANSWER_MS);
      this.out.set(id, { waiting: next, cost, timeout });
      this.socket?.send(questionMessage(id, next.question));
    }
  }

  private pumpIn(ms: number): void {
    this.pumping = setTimeout(() => this.pump(), ms);
  }

  /** A line can die without closing. Then nothing arrives any more, not even the answer to a ping. */
  private listen(): void {
    if (!this.up) return;
    if (this.clock() - this.lastHeardMs > SILENCE_MS) {
      const dead = this.socket;
      this.lost();
      dead?.close();
    } else this.socket?.send(PING);
  }
}
