/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import { marketsReader, type App } from '../../src/app.js';
import { buildRecord, Failure, readAccount } from '../../src/domain/build.js';
import { endOf } from '../../src/domain/end.js';
import { forgetReading } from '../../src/store/readings.js';
import { VenueError } from '../../src/errors.js';
import { parseAmount } from '../../src/money.js';
import { Pace } from '../../src/domain/pace.js';
import { VenueClient } from '../../src/venue/client.js';
import { DayPrices } from '../../src/venue/proofs.js';
import { randomOf, type Random } from '../support/random.js';
import { RECHECK_MS } from '../../src/env.js';
import { DAY, HOUR, UNPRICED } from '../support/trader.js';
import { compare } from '../support/truth.js';
import { MemoryDb, Unknown } from './memory-db.js';
import { Market, Person } from './people.js';
import { CALM, MIDNIGHT, STEP, Venue, type Weather } from './venue.js';

const MINUTE = 60_000;
/** How many of the people are of the kind whose missing trades leave the fewest traces. */
const QUIET = Number(process.env.TRADER_RECORD_QUIET ?? 0.12);
const URL_OF = 'http://venue.test';
/** How much of the exchange's limit the service may use in a minute. */
const SHARE = Number(process.env.TRADER_RECORD_SHARE ?? Infinity);
/** Followed people are only read between two records here. With a small share a record takes hours, and the venue has to keep what is new for so long. */
const IS_SLOW = SHARE !== Infinity;
const PLACES = { venueUrl: URL_OF, explorerUrl: URL_OF, appFilesUrl: URL_OF, arbitrumUrl: `${URL_OF}/arbitrum` };

/** One stored block, which is a valid way to write LZ4. */
function lz4(text: string): Buffer {
  const body = Buffer.from(text);
  const head = Buffer.from([0x04, 0x22, 0x4d, 0x18, 0x60, 0x40, 0x82, 0, 0, 0, 0]);
  head.writeUInt32LE((body.length | 0x80000000) >>> 0, 7);
  return Buffer.concat([head, body, Buffer.alloc(4)]);
}

export type Outcome =
  | { readonly kind: 'signed'; readonly wrong: readonly string[] }
  | { readonly kind: 'refused'; readonly why: string }
  | { readonly kind: 'failed'; readonly why: string };
export interface Step {
  readonly who: string;
  readonly calm: boolean;
  /** Rows of them are really gone at the venue, so no file is right as well. */
  readonly isGone: boolean;
  /** A trade that never happened counts for them, from before the beginning of the venue's list. That cannot be told from a forgotten one. */
  readonly isSpoiled: boolean;
  readonly outcome: Outcome;
}

/**
 * The service with everything it shares between records, but for its server: it reads, stores, looks again and judges as it does in
 * earnest. Time only passes when somebody waits, and our own clock can be off.
 */
export class World {
  readonly random: Random;
  readonly people: readonly Person[];
  readonly venue: Venue;
  readonly db: MemoryDb;
  readonly told: string[] = [];
  /** The time at the venue. */
  now: number;
  /** How far our own clock is off. */
  private off = 0;
  app: App;
  private count = 0;
  /** When the process we are in began. Its clock that only goes forward counts from there. */
  private born = 0;
  /** After so many more requests the power goes. */
  private cutAfter = Infinity;
  private cut: () => void = () => undefined;

  constructor(
    readonly seed: number,
    met: Map<string, number>,
    {
      share = SHARE,
      people,
      cuts = 0,
    }: {
      /** How likely the power goes while a record is being made. */
      readonly cuts?: number;
      readonly share?: number;
      readonly people?: (market: Market, now: number) => readonly Person[];
    } = {},
  ) {
    this.random = randomOf(seed);
    const { whole, chance } = this.random;
    // Mostly around a midnight, where days close and records end.
    const midnight = Date.UTC(2026, 11, 20) + whole(0, 3) * DAY;
    this.now = chance(0.6) ? midnight + whole(-20, 90) * MINUTE : midnight + whole(90, 1_400) * MINUTE;
    const market = new Market(seed);
    const last = this.now + (IS_SLOW ? 18 : 9) * HOUR;
    this.people =
      people?.(market, this.now) ??
      [...Array(whole(1, 3))].map(
        (_, i) => new Person((seed * 8 + i + 1).toString(16), this.random, market, this.now, last, chance(0.5), chance(QUIET)),
      );
    this.venue = new Venue(market, this.people, this.random, () => this.now, met);
    this.venue.page = this.random.pick([2_000, 2_000, 40, 15]);
    this.db = new MemoryDb(() => this.now);
    const log = (data: object, message: string): void =>
      void this.told.push(`${new Date(this.now).toISOString()} ${message} ${JSON.stringify(data)}`);
    this.cuts = { chance: cuts, random: randomOf(seed ^ 0x5eed) };
    this.start = (isAgain) => ({
      sql: this.db.sql,
      venue: new VenueClient(PLACES, share, isAgain),
      pace: new Pace(share),
      settings: {
        ourFee: { perpBps: parseAmount('3'), spotBps: parseAmount('8') },
        ...PLACES,
        isMadeUp: false,
        weightPerMinute: share,
        recordsPerHour: 100,
        maxFollowed: 10,
        followSeconds: 900,
        recheckMs: RECHECK_MS,
        keepDays: null,
      },
      // Whether there is a file hangs on the checks alone.
      signer: null,
      publicUrl: URL_OF,
      log: { info: log, warn: log },
      markets: marketsReader(),
      prices: new DayPrices(this.db.sql),
    });
    this.app = this.start(false);
  }
  private readonly cuts: { readonly chance: number; readonly random: Random };
  /** A process that has just begun: it knows what stands in the database and nothing else. */
  private readonly start: (isAgain: boolean) => App;

  /** For the next record: after so many requests the power goes, and after so many more once more. */
  interruptAfter: number[] = [];
  /** `work` in a process that stands still for good after so many more requests, as if the power went. True: it went. */
  async until(requests: number, work: () => Promise<unknown>): Promise<boolean> {
    this.cutAfter = requests;
    const gone = new Promise<true>((resolve) => (this.cut = () => resolve(true)));
    try {
      return await Promise.race([gone, work().then(() => false)]);
    } finally {
      this.cutAfter = Infinity;
    }
  }
  restart(): void {
    this.now += 5_000;
    this.born = this.now;
    this.app = this.start(true);
  }

  /** Everything the service takes from outside, for as long as `work` runs. */
  async inside<T>(work: () => Promise<T>): Promise<T> {
    const real = {
      now: Date.now,
      ticks: performance.now,
      timer: globalThis.setTimeout,
      fetch: globalThis.fetch,
      abort: AbortSignal.timeout,
    };
    this.born = this.now;
    Date.now = () => this.now + this.off;
    performance.now = () => this.now - this.born;
    AbortSignal.timeout = () => new AbortController().signal;
    globalThis.setTimeout = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
      this.now += Math.ceil(ms);
      queueMicrotask(() => run(...args));
      return { unref: () => undefined, ref: () => undefined };
    }) as never;
    globalThis.fetch = (async (url: string, init?: { body?: string }) => {
      if (--this.cutAfter < 0) {
        this.cut();
        return new Promise(() => undefined);
      }
      // An answer takes a moment, and in that moment the venue goes on.
      this.now += this.random.whole(20, 900);
      const file = /\/Mainnet\/builder_fills\/(.*)\.csv\.lz4$/.exec(url);
      const body = this.venue.answer(file ? { type: 'appFile', name: file[1] } : JSON.parse(init!.body!));
      if (body === undefined) return { ok: false, status: 502, headers: new Headers(), json: async () => null };
      if (file && body === null) return { ok: false, status: 403, headers: new Headers() };
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => body as unknown,
        arrayBuffer: async () => lz4(String(body)),
      };
    }) as never;
    try {
      return await work();
    } finally {
      Object.assign(Date, { now: real.now });
      Object.assign(performance, { now: real.ticks });
      Object.assign(AbortSignal, { timeout: real.abort });
      Object.assign(globalThis, { setTimeout: real.timer, fetch: real.fetch });
    }
  }

  /** Whether we hold a trade of theirs that never happened, from before the oldest one the venue still lists. */
  isSpoiled(who: Person): boolean {
    const { fills, twaps } = who.account(this.now)!;
    const begins = { fills: fills[0]?.time ?? Infinity, twaps: twaps[0]?.fill.time ?? Infinity };
    const invented = new Set(this.venue.invented.filter((i) => i.address === who.address).map((i) => `${i.tid} ${i.time}`));
    return this.db
      .all('fills')
      .some(
        (f) =>
          f.address === who.address &&
          invented.has(`${f.tid} ${Number(f.time_ms)}`) &&
          Number(f.time_ms) <= (f.twap_id === null ? begins.fills : begins.twaps),
      );
  }
  /** The trades the venue no longer lists. */
  private forgotten(who: Person, t = this.now): Set<string> {
    const keyOf = (f: { tid: number; time: number }): string => `${f.tid} ${f.time}`;
    // The venue answers in steps of time.
    const { fills, twaps } = who.account(Math.floor(t / STEP) * STEP)!;
    const listed = new Set([...fills, ...twaps.map((s) => s.fill)].map(keyOf));
    const { fills: all, twaps: slices } = who.at(t);
    return new Set([...all, ...slices.map((s) => s.fill)].map(keyOf).filter((key) => !listed.has(key)));
  }
  /** People the service follows: it reads what is new of them every quarter of an hour, with the venue well at that moment. */
  readonly followed = new Set<Person>();
  /** Of whom something is on no list, now or later. */
  readonly gone = new Set<Person>();
  async pass(ms: number): Promise<void> {
    const until = this.now + ms;
    do {
      this.now = Math.min(until, this.now + 15 * MINUTE);
      const { weather } = this.venue;
      this.venue.weather = CALM;
      for (const who of this.followed) await this.follow(who);
      this.venue.weather = weather;
    } while (this.now < until);
  }
  /** Our own clock jumps, as it does when a computer is set right. */
  jump(ms: number): void {
    this.off += ms;
  }

  private async account(address: string): Promise<void> {
    await this.db.sql`INSERT INTO accounts (address, last_read_at) VALUES (${address}, ${null}) ON CONFLICT DO NOTHING`;
  }
  /** What the service does by itself for an address it follows. */
  async follow(who: Person): Promise<void> {
    await this.account(who.address);
    try {
      await readAccount(this.app, {
        venue: this.app.venue.for('following'),
        address: who.address,
        until: await this.app.venue.now('following'),
      });
    } catch (err) {
      if (this.venue.unknown !== null) throw new Unknown(this.venue.unknown);
      if (err instanceof Unknown) throw err;
    }
  }
  async record(who: Person, askedFrom: number | null): Promise<Outcome> {
    const id = `record-${++this.count}`;
    const { address } = who;
    const before = this.forgotten(who);
    await this.account(address);
    await this.db
      .sql`INSERT INTO records (id, address, caller, asked_from_ms, state) VALUES (${id}, ${address}, ${'somebody'}, ${askedFrom}, 'reading')`;
    const build = (): Promise<void> => buildRecord(this.app, { id, address, askedFrom, caller: 'somebody' });
    for (let tries = 1; ; tries++)
      try {
        const { random } = this.cuts;
        for (const requests of this.interruptAfter.splice(0)) if (await this.until(requests, build)) this.restart();
        while (random.chance(this.cuts.chance) && (await this.until(random.whole(0, 70), build))) this.restart();
        if (this.db.all('records').find((r) => r.id === id)!.state === 'reading') await build();
        break;
      } catch (err) {
        if (err instanceof Failure) return { kind: 'failed', why: err.code };
        if (this.venue.unknown !== null) throw new Unknown(this.venue.unknown);
        if (err instanceof Unknown) throw err;
        // As in jobs.ts: something went wrong on our side.
        if (!(err instanceof VenueError)) return { kind: 'failed', why: `crashed: ${String(err)}` };
        if (tries === 20) {
          await forgetReading(this.db.sql, { address, askedFrom });
          await this.db.sql`UPDATE records SET state = 'failed' WHERE id = ${id}`;
          return { kind: 'failed', why: 'trader_record.venue_unavailable' };
        }
        // As in jobs.ts.
        this.now += Math.min(60_000, 1_000 * 2 ** Math.min(tries, 6));
      }
    const made = this.db.all('records').find((r) => r.id === id)!;
    const result = made.result as RecordResult;
    if (!result.signable) {
      const check = result.checks.find((c) => c.outcome === 'failed') ?? result.checks.find((c) => c.outcome !== 'passed')!;
      return { kind: 'refused', why: `${result.completeness} ${check.name}: ${check.says}` };
    }
    const rows = this.db
      .all('record_events')
      .filter((r) => r.content_id === made.content_id)
      .map((r) => r.event as RecordEvent);
    const held = new Set(this.db.all('ledger_updates').flatMap((r) => (r.address === address ? [String(r.hash)] : [])));
    if (who.isForeign && who.at(this.now).truth.some((e) => e.coin === UNPRICED && e.t < Date.parse(result.to)))
      return { kind: 'signed', wrong: ['a market that is not paid in dollars'] };
    const [from, to] = [result.completeness === 'complete' ? 0 : Date.parse(result.from), Date.parse(result.to)];
    const inside = (keys: ReadonlySet<string>): number =>
      [...keys].filter((key) => Number(key.split(' ')[1]) >= from && Number(key.split(' ')[1]) < to).length;
    const isCalm = this.venue.weather === CALM;
    const { wrong } = compare(
      { result, rows },
      who.at(this.now),
      (coin, midnight) => this.venue.market.text(coin, midnight - 1),
      held,
      isCalm,
      // A server that is behind lists an older trade for longer, so then fewer may be said to be gone.
      [isCalm ? inside(before) : 0, inside(this.forgotten(who))],
      { askedFrom, ...(isCalm && !this.gone.has(who) && who.keeps === Infinity ? { isAllListed: true } : {}) },
    );
    return { kind: 'signed', wrong };
  }
}

/** Two entries that follow each other and come to nothing: there and back. */
function ways(ledger: readonly any[]): (readonly any[])[] {
  const amount = ({ delta }: any): string => String(delta.usdc ?? delta.amount ?? delta.netWithdrawnUsd);
  const kind = ({ delta }: any): string => delta.type.replace(/Deposit|Withdraw/, '').replace('spotTransfer', 'send');
  return ledger.flatMap((row, i) => {
    const next = ledger[i + 1];
    return next !== undefined && kind(row) === kind(next) && amount(row) === amount(next) ? [[row, next]] : [];
  });
}

/** Some records one after the other in bad weather, and then one for everybody when it is over. */
export async function live(world: World, note: (step: Step) => void): Promise<void> {
  const { random, venue, people } = world;
  const { whole, chance, pick, spread } = random;
  // For some the venue has forgotten the oldest trades, and for some a row or a few are on no list, now or later.
  const { gone } = world;
  for (const who of people) {
    const roll = who.quiet ? 0.15 : random.next();
    if (roll < 0.1) who.forgotten = who.moment(world.now, random.next());
    else if (roll < 0.2) {
      const { fills, twaps, funding, ledger } = who.account(world.now)!;
      const [type, rows] = who.quiet
        ? (['userFillsByTime', fills] as const)
        : pick([
            ['userFillsByTime', fills],
            ['userTwapSliceFillsByTime', twaps],
            ['userFunding', funding],
            ['userNonFundingLedgerUpdates', ledger],
            ['userNonFundingLedgerUpdates', ledger],
          ] as const);
      if (rows.length === 0) continue;
      // Often a way in and out again: that leaves the fewest traces.
      const trips = rows.flatMap((row, i) =>
        row.startPosition === '0' && row.sz === rows[i + 1]?.sz && row.coin === rows[i + 1].coin ? [i] : [],
      );
      const isTrip = trips.length > 0 && chance(0.7);
      const from = isTrip ? pick(trips) : whole(0, rows.length - 1);
      const pairs = type === 'userNonFundingLedgerUpdates' ? ways(rows) : [];
      const some = pairs.length > 0 && chance(0.8) ? pick(pairs) : rows.slice(from, from + (isTrip ? 2 : pick([1, 2, 2, 5])));
      const lost = new Set(some.map((row) => JSON.stringify(row)));
      const before = venue.hides;
      venue.hides = (asked, row, user) =>
        (asked === type && user === who.address && lost.has(JSON.stringify(row))) || before(asked, row, user);
    } else continue;
    gone.add(who);
  }
  for (const who of people) if (who.isForeign) gone.add(who);
  // Some are followed, because the venue soon forgets what they did. They were read whole once, and then every quarter of an hour.
  for (const who of people)
    if (!gone.has(who) && chance(0.2)) {
      await world.follow(who);
      who.keeps = Math.max(whole(4, 40), who.busiest(world.now + 9 * HOUR, IS_SLOW ? 12 * HOUR : 30 * MINUTE) + 1);
      world.followed.add(who);
    }
  const bad = (): Weather => ({
    slow: pick([0, 0.2, 0.5, 0.8]),
    behindMs: spread(2_000, 30 * HOUR),
    faults: pick([0, 0.02, 0.1]),
  });
  const ask = async (who: Person, calm: boolean): Promise<Outcome> => {
    const from = chance(0.7) ? null : MIDNIGHT(world.now) - whole(0, 20) * DAY;
    const asked = from !== null && from < endOf(world.now) ? from : null;
    const outcome = await world.record(who, asked);
    note({ who: who.address, calm, isGone: gone.has(who), isSpoiled: world.isSpoiled(who), outcome });
    return outcome;
  };
  for (let n = whole(1, 4); n > 0; n--) {
    venue.weather = bad();
    const who = pick(people);
    if (chance(0.15)) world.jump(pick([-1, 1]) * whole(1, 90) * MINUTE);
    if (chance(0.25)) await world.follow(who);
    await ask(who, false);
    // Now and then the slow server is well again, and only what is kept from before is not.
    await world.pass(spread(1_000, 80 * MINUTE));
  }
  venue.weather = CALM;
  for (const who of people) {
    await ask(who, true);
    await world.pass(spread(1_000, 20 * MINUTE));
  }
}
