import { ticks } from '../clock.js';
import { VenueError } from '../errors.js';
import { readStatus } from './rows.js';
import { sure } from '@intafaced/feature-kit';

export type InfoRequest = { type: string; [key: string]: string | number | boolean | Readonly<Record<string, string | number>> };

/** Who reads for one record sees only this. */
export interface Reader {
  /** `rows`: about how many rows a list will have, when that is known to be few. It is what the read is first charged for. */
  info(request: InfoRequest, rows?: number): Promise<unknown>;
  /** The chain's own block explorer. */
  explorer(request: { type: 'userDetails'; user: string }): Promise<unknown>;
}
/** Reads whose answers have to be of one moment. */
export interface Together {
  /** Waits until so much may be spent at once, and then `work` does it without a pause in between. */
  together<T>(points: number, work: (venue: Reader) => Promise<T>): Promise<T>;
}
/** The two places that are not the venue itself. */
export interface Beside {
  /** A day's file of an app. */
  appFile(name: string): Promise<Response>;
  arbitrum(method: string, params: readonly unknown[]): Promise<unknown>;
}

/** The four places this service reads. */
export interface Places {
  readonly venueUrl: string;
  readonly explorerUrl: string;
  readonly appFilesUrl: string;
  readonly arbitrumUrl: string;
}

interface Spent {
  at: number;
  readonly who: string;
  weight: number;
}
interface Waiting {
  readonly who: string;
  readonly weight: number;
  readonly go: (spent: Spent) => void;
}
/** Who waits here gives up at once when it is stopped. */
const orStopped = (signal: AbortSignal | undefined, stop: () => void): (() => void) => {
  signal?.addEventListener('abort', stop, { once: true });
  return () => signal?.removeEventListener('abort', stop);
};

const LISTS = new Set(['fundingHistory', 'userFillsByTime', 'userTwapSliceFillsByTime', 'userFunding', 'userNonFundingLedgerUpdates']);
/** `webData2` has no published weight; we count it double. */
const WEIGHTS: Record<string, number> = {
  clearinghouseState: 2,
  spotClearinghouseState: 2,
  webData2: 40,
  candleSnapshot: 40,
  exchangeStatus: 2,
};
export const FULL_PAGE = 2_000;
/** Rows that can have come since we last looked. With a share that a single full page passes anyway, waiting for them is not worth it. */
const SOME_NEW = 200;
const A_FEW_NEW = 40;
const TRIES = 4;
const MINUTE = 60_000;
const CLOCK_MS = 60_000;
/** So long the newest time somebody told us counts. */
const CLOCK_KEPT_MS = 3_600_000;
/** One look at the venue's clock a minute. It goes at once, so there is always room left for it. */
const CLOCK_POINTS = 2;
const NO_SHARE = 'this service has no share of the limit, so it asks nobody';

export const weightOf = (type: string, rows = FULL_PAGE): number => (LISTS.has(type) ? 20 + Math.ceil(rows / 20) : (WEIGHTS[type] ?? 20));
/** What is left of a minute for everything but the clock. */
export const roomOf = (perMinute: number | null): number => Math.max(1, (perMinute ?? 0) - CLOCK_POINTS);
/** Rows a list is taken to have when it had so many the last time. */
const rowsNow = (rows: number, room: number): number => Math.min(FULL_PAGE, rows + (room < weightOf('userFunding') ? A_FEW_NEW : SOME_NEW));
/** What has to be free for it. */
export const holdOf = (rows: number, room: number): number => weightOf('userFunding', rowsNow(rows, room));
const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/**
 * Plain public reads, and **the only place from which this service asks anybody outside.** `packages/venue-hyperliquid` reads the test network
 * only and has no `webData2`, so this service has a small reader of its own.
 *
 * External: 1,200 weight a minute per IP address; most reads cost 20, account states 2, the explorer 40, lists 1 more per 20 rows.
 */
export class VenueClient {
  private spent: Spent[] = [];
  private waiting: Waiting[] = [];
  private pausedUntil = 0;
  private timer: NodeJS.Timeout | undefined;
  /** What the venue's clock said, and when by ours that only goes forward. */
  private readings: { readonly at: number; readonly time: number }[] = [];
  private clock: Promise<void> | undefined;
  /** How many rows a list of somebody had from a moment on, by its kind and whose it is. */
  private readonly sizes = new Map<string, { readonly from: number; readonly rows: number }[]>();

  constructor(
    private readonly places: Places,
    /** Null: nobody has said how much we may ask, so no request leaves, to none of the four places. */
    private readonly perMinute: number | null,
    /** Whether another process may have asked until just now. Nobody knows how much, so the first minute counts as used up. */
    isAfterAnother = false,
  ) {
    if (isAfterAnother && perMinute !== null) for (const points of [perMinute, CLOCK_POINTS]) this.spend('before', points);
  }
  /** What is left for everything but the clock. */
  private get room(): number {
    return roomOf(this.perMinute);
  }

  /**
   * Reads on behalf of somebody. Whoever used the least in the last minute goes first, so a large address does not hold up a small one.
   * `paid`: told of every read what it cost. `signal`: once it is given, nothing more is asked, also not what waits for its turn.
   */
  for(who: string, paid: (points: number) => void = () => undefined, signal?: AbortSignal): Reader & Together & Beside {
    const reader = (admit: (weight: number) => Promise<Spent | null>): Reader => ({
      info: (request, rows) =>
        this.ask(`${this.places.venueUrl}/info`, {
          request,
          weight: weightOf(request.type, rows ?? this.expected(request)),
          admit,
          paid,
          signal,
        }),
      explorer: (request) => this.ask(`${this.places.explorerUrl}/explorer`, { request, weight: 40, admit, paid, signal }),
    });
    const admit = (weight: number): Promise<Spent> => this.admit(who, weight, signal);
    return {
      ...reader(admit),
      together: async (points, work) => {
        const entry = await admit(points);
        let left = points;
        try {
          // What goes beyond, a second try for example, waits its turn like any other read.
          return await work(reader(async (weight) => ((left -= weight) >= 0 ? null : admit(weight))));
        } finally {
          // Some seconds have passed, and the minute counts from the last of them.
          entry.at = ticks();
        }
      },
      appFile: (name) => this.send(`${this.places.appFilesUrl}/Mainnet/builder_fills/${name}`, { init: {}, patience: 60_000, signal }),
      arbitrum: async (method, params) => {
        const response = await this.send(this.places.arbitrumUrl, {
          init: post({ jsonrpc: '2.0', id: 1, method, params }),
          patience: 20_000,
          signal,
        });
        if (!response.ok) throw new Error(`answered ${response.status}`);
        return response.json();
      },
    };
  }

  /**
   * The venue's clock. We never go by our own: around midnight the two can be on different days, and somebody can set ours right. The newest
   * time any of its servers has told us counts, because some of them are behind.
   *
   * People wait for this one with an open call, so it goes at once or not at all. Room is kept for one a minute. When that one gets no answer,
   * another try goes only if there happens to be room for it.
   */
  async now(who: string): Promise<number> {
    if (ticks() - (this.readings.at(-1)?.at ?? -Infinity) > CLOCK_MS)
      await (this.clock ??= this.readClock(who).finally(() => (this.clock = undefined)));
    return Math.floor(Math.max(...this.readings.map(({ at, time }) => time + ticks() - at)));
  }
  private async readClock(who: string): Promise<void> {
    const atOnce = async (weight: number): Promise<Spent> => {
      if (this.perMinute === null) throw new VenueError(NO_SHARE);
      if (ticks() < this.pausedUntil) throw new VenueError('the venue asked us to slow down');
      if (this.used() + weight > this.perMinute) throw new VenueError('the share of this minute is used up');
      return this.spend(who, weight);
    };
    const request = { type: 'exchangeStatus' };
    const { time } = readStatus(await this.ask(`${this.places.venueUrl}/info`, { request, weight: weightOf(request.type), admit: atOnce }));
    this.readings = [...this.readings.filter(({ at }) => ticks() - at < CLOCK_KEPT_MS), { at: ticks(), time }];
  }

  /** The one request to the outside in this service. */
  private async send(
    url: string,
    { init, patience = 20_000, signal }: { init: RequestInit; patience?: number | undefined; signal?: AbortSignal | undefined },
  ): Promise<Response> {
    if (this.perMinute === null) throw new VenueError(NO_SHARE);
    signal?.throwIfAborted();
    const late = AbortSignal.timeout(patience);
    return fetch(url, { ...init, redirect: 'error', signal: signal === undefined ? late : AbortSignal.any([late, signal]) });
  }

  /**
   * One read, asked again when a server drops it, breaks off or answers nonsense: that happens to one in some hundred, and a record takes
   * dozens. Being told to slow down is no answer either, only later.
   */
  private async ask(
    url: string,
    {
      request,
      weight,
      admit,
      paid = () => undefined,
      signal,
    }: {
      request: InfoRequest;
      weight: number;
      admit: (weight: number) => Promise<Spent | null>;
      paid?: (points: number) => void | undefined;
      signal?: AbortSignal | undefined;
    },
  ): Promise<unknown> {
    let problem = '';
    for (let attempt = 0; attempt < TRIES; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
      const entry = await admit(weight);
      let response: Response;
      let body: unknown;
      try {
        response = await this.send(url, { init: post(request), signal }).finally(() => {
          // The venue counts it when it gets there, which was before this moment.
          if (entry !== null) entry.at = ticks();
        });
        if (response.status === 429) {
          const seconds = Number(response.headers.get('retry-after'));
          this.pausedUntil = ticks() + (seconds > 0 && seconds < 600 ? seconds * 1_000 : 60_000);
          throw new VenueError(`${request.type}: the venue asked us to slow down`);
        }
        if (!response.ok) {
          problem = `answered ${response.status}`;
          continue;
        }
        body = await response.json();
      } catch (err) {
        if (err instanceof VenueError) throw err;
        signal?.throwIfAborted();
        problem = `no whole answer (${err instanceof Error ? err.message : String(err)})`;
        continue;
      }
      // It never says "nothing" this way to what we ask.
      if (body === null) {
        problem = 'answered with nothing';
        continue;
      }
      const cost = LISTS.has(request.type) && Array.isArray(body) ? weightOf(request.type, body.length) : weight;
      if (Array.isArray(body)) this.learn(request, body.length);
      if (entry !== null && entry.weight !== cost) {
        entry.weight = cost;
        this.serve();
      }
      paid(cost);
      return body;
    }
    throw new VenueError(`${request.type}: ${problem}`);
  }

  /**
   * About how many rows this will be: from later on a list has fewer than it had from an earlier moment. A read that is taken for a full page
   * waits until it may cost that much, and with a small share those are minutes. What it did cost is counted afterwards in any case.
   */
  private expected({ type, user, startTime }: InfoRequest): number | undefined {
    const known = this.sizes.get(`${type} ${user}`)?.filter(({ from }) => from <= Number(startTime)) ?? [];
    if (known.length === 0) return undefined;
    // By the nearest moment. Of several answers from there the longest: one that is empty can be from a server that is behind.
    const nearest = Math.max(...known.map(({ from }) => from));
    const rows = Math.max(...known.flatMap((k) => (k.from === nearest ? [k.rows] : [])));
    return rowsNow(rows, this.room);
  }
  /** `rows`: how many this list has from `startTime` on, by an answer or by what we hold when it was read to its end. */
  learn({ type, user, startTime }: InfoRequest, rows: number): void {
    if (user === undefined || !LISTS.has(type)) return;
    if (this.sizes.size > 10_000) this.sizes.clear();
    const key = `${type} ${user}`;
    this.sizes.set(key, [...(this.sizes.get(key) ?? []), { from: Number(startTime), rows }].slice(-10));
  }

  /** How long the lists of this address were. */
  forget(address: string): void {
    for (const key of this.sizes.keys()) if (key.endsWith(` ${address}`)) this.sizes.delete(key);
  }

  private spend(who: string, weight: number): Spent {
    const entry = { at: ticks(), who, weight };
    this.spent.push(entry);
    return entry;
  }
  private admit(who: string, weight: number, signal?: AbortSignal): Promise<Spent> {
    return new Promise((resolve, refuse) => {
      if (this.perMinute === null) return refuse(new VenueError(NO_SHARE));
      if (signal?.aborted) return refuse(signal.reason);
      const done = orStopped(signal, () => {
        this.waiting = this.waiting.filter((w) => w !== mine);
        refuse(sure(signal).reason);
      });
      const go = (spent: Spent): void => {
        done();
        resolve(spent);
      };
      const mine: Waiting = { who, weight, go };
      this.waiting.push(mine);
      this.serve();
    });
  }

  /** Until when a read counts. One that costs more than a minute has counts for as many minutes as it is worth. */
  private endOf({ at, weight }: Spent): number {
    return at + MINUTE * Math.max(1, weight / this.room);
  }
  /** What counts now, of everybody or of one. */
  private used(who?: string): number {
    const now = ticks();
    this.spent = this.spent.filter((s) => this.endOf(s) > now);
    return this.spent.reduce((sum, s) => (who === undefined || s.who === who ? sum + Math.min(s.weight, this.room) : sum), 0);
  }

  /**
   * In no minute we use more than our share, the clock included. Only a single read that costs more than all of it can: it goes when nothing
   * else counts any more, and after it nothing goes until the average is right again. From 122 points on there is no such read.
   */
  private serve(): void {
    clearTimeout(this.timer);
    const now = ticks();
    while (this.waiting.length > 0 && now >= this.pausedUntil) {
      const next = this.waiting.reduce((best, w) => (this.used(w.who) < this.used(best.who) ? w : best));
      if (this.used() + Math.min(next.weight, this.room) > this.room) break;
      this.waiting = this.waiting.filter((w) => w !== next);
      next.go(this.spend(next.who, next.weight));
    }
    if (this.waiting.length === 0) return;
    const free = now < this.pausedUntil ? this.pausedUntil : Math.min(...this.spent.map((s) => this.endOf(s)));
    this.timer = setTimeout(() => this.serve(), Math.max(1, free - now));
  }
}
