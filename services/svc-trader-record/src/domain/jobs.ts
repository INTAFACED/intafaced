import type { Deleted, FailureCode } from '@intafaced/trader-record-contract';
import type { App } from '../app.js';
import { ticks } from '../clock.js';
import { StoppedError, UnreadableError, VenueError } from '../errors.js';
import { InTurn } from '../in-turn.js';
import { FOLLOWED } from './pace.js';
import { buildRecord, Failure, readAccount, readingOf, type Job } from './build.js';
import { forget } from './forget.js';
import { forgetReading } from '../store/readings.js';

/** Addresses worked on side by side. They share one limit on venue reads, and whoever used the least of it goes first. */
const SIDE_BY_SIDE = 8;
/** Of these, one caller gets this many at most. So there is always room for somebody else. */
const PER_CALLER = 2;
/** What we read for followed addresses, as one of the callers. */
const FOLLOWING = 'following';
const MAX_VENUE_FAILURES = 20;
/** The same thing that cannot be read, so often in a row, is no bad moment. */
const MAX_UNREADABLE = 5;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Records nobody has asked for in a long time that go in one round. */
const SWEPT = 20;

/** Work on one address. */
interface Run {
  readonly caller: string;
  /** From which day on a record is made, null for the beginning. Undefined: the address is followed. */
  readonly askedFrom: number | null | undefined;
  readonly stop: AbortController;
  readonly over: Promise<void>;
}

/** Works off the records that are asked for, and keeps followed addresses up to date. What a crash interrupts is picked up again. */
export class Jobs {
  /** Addresses being read now. One at a time each, so that two readers never number the same trades. */
  private readonly busy = new Map<string, Run>();
  /** Addresses something is deleted of right now. Nothing new begins for them. */
  private readonly held = new Set<string>();
  /** Addresses something was deleted of since this round began. Its lists can be from before that, so it begins nothing for them. */
  private readonly deletedMeanwhile = new Set<string>();
  /** New records of an address and deleting there, one after the other. */
  readonly turns = new InTurn();
  private sweptAt = -Infinity;
  private readonly failures = new Map<string, { count: number; retryAt: number; unreadable: { says: string; times: number } }>();

  constructor(private readonly app: App) {}

  async tick(): Promise<void> {
    await this.sweep();
    // Without a share of the exchange's limit nothing is asked of it. What was begun waits, and goes on when there is one.
    if (this.app.settings.weightPerMinute === null) return;
    if (this.busy.size >= SIDE_BY_SIDE) return;
    const hasRoom = (caller: string): boolean =>
      this.busy.size < SIDE_BY_SIDE && [...this.busy.values()].filter((run) => run.caller === caller).length < PER_CALLER;
    this.deletedMeanwhile.clear();
    const waiting = await this.app.sql`SELECT id, address, asked_from_ms, caller FROM records WHERE state = 'reading' ORDER BY created_at`;
    for (const row of waiting) {
      const job: Job = {
        id: String(row.id),
        address: String(row.address),
        askedFrom: row.asked_from_ms === null ? null : Number(row.asked_from_ms),
        caller: String(row.caller),
      };
      // Several can wait for one reading. The first of them whose caller has room starts it, for all of them.
      if ((this.failures.get(readingOf(job.address, job.askedFrom))?.retryAt ?? 0) > ticks() || !hasRoom(job.caller)) continue;
      this.start(job.address, { caller: job.caller, askedFrom: job.askedFrom, work: (signal) => this.build(job, signal) });
    }
    const { followSeconds } = this.app.settings;
    const due = await this.app.sql`SELECT address FROM accounts WHERE address IN (SELECT address FROM records WHERE follows)
      AND (last_read_at IS NULL OR last_read_at < now() - make_interval(secs => ${followSeconds})) ORDER BY last_read_at NULLS FIRST LIMIT 10`;
    for (const row of due)
      if (hasRoom(FOLLOWING))
        this.start(String(row.address), {
          caller: FOLLOWING,
          askedFrom: undefined,
          work: (signal) => this.follow(String(row.address), signal),
        });
  }

  async stop(): Promise<void> {
    await Promise.race([
      Promise.allSettled([...this.busy.values()].map((run) => run.over)),
      new Promise((resolve) => setTimeout(resolve, 5_000).unref()),
    ]);
  }

  private start(
    address: string,
    { caller, askedFrom, work }: { caller: string; askedFrom: Run['askedFrom']; work: (signal: AbortSignal) => Promise<void> },
  ): void {
    if (this.busy.has(address) || this.held.has(address) || this.deletedMeanwhile.has(address)) return;
    const stop = new AbortController();
    const over = work(stop.signal)
      .catch((err: unknown) => this.app.log.warn({ err: String(err) }, 'work on an address failed'))
      .finally(() => this.busy.delete(address));
    this.busy.set(address, { caller, askedFrom, stop, over });
  }

  /**
   * Deletes a record. What is being read only for it stops first, so that nothing comes after. Null: there is no such record, or, with
   * `unaskedDays`, somebody has asked for it since.
   */
  remove(id: string, address: string, unaskedDays: number | null = null): Promise<Deleted | null> {
    return this.turns.run(address, async () => {
      this.held.add(address);
      try {
        const run = this.busy.get(address);
        if (run !== undefined && !(await this.isWantedWithout(id, address, run))) {
          run.stop.abort(new StoppedError('what this was read for is deleted'));
          await run.over;
        }
        const deleted = await forget(this.app, { id, address, unaskedDays });
        if (deleted !== null && deleted.left !== 'same_address') {
          for (const reading of this.failures.keys()) if (reading.startsWith(`${address} `)) this.failures.delete(reading);
          this.app.pace.forget(address);
          this.app.venue.forget(address);
        }
        return deleted;
      } finally {
        this.deletedMeanwhile.add(address);
        this.held.delete(address);
      }
    });
  }
  private async isWantedWithout(id: string, address: string, { askedFrom }: Run): Promise<boolean> {
    const others =
      askedFrom === undefined
        ? await this.app.sql`SELECT 1 FROM records WHERE address = ${address} AND id <> ${id} AND follows LIMIT 1`
        : await this.app.sql`SELECT 1 FROM records WHERE address = ${address} AND id <> ${id}
            AND state = 'reading' AND COALESCE(asked_from_ms, -1) = ${askedFrom ?? -1} LIMIT 1`;
    return others.length > 0;
  }

  /**
   * What nobody has asked for in so many days goes by itself. Once an hour, when nothing is being read, and after a day without such a moment
   * all the same. Never what is being read, or still will be.
   */
  private async sweep(): Promise<void> {
    const { keepDays, weightPerMinute } = this.app.settings;
    const since = ticks() - this.sweptAt;
    if (keepDays === null || since < HOUR || (this.busy.size > 0 && since < DAY)) return;
    const old = await this.app.sql`SELECT id, address FROM records WHERE last_asked_at < now() - make_interval(days => ${keepDays})
      AND (state <> 'reading' OR ${weightPerMinute === null}) ORDER BY last_asked_at LIMIT ${SWEPT}`;
    let count = 0;
    for (const row of old)
      try {
        if (!this.busy.has(String(row.address)) && (await this.remove(String(row.id), String(row.address), keepDays)) !== null) count++;
      } catch (err) {
        // People's records go before. In an hour it is tried again.
        this.app.log.warn({ record: String(row.id), err: String(err) }, 'an old record was not deleted');
      }
    if (count > 0) this.app.log.info({ count, keepDays }, 'records nobody has asked for are deleted');
    // More of them are there. The next round goes on.
    if (count < SWEPT) this.sweptAt = ticks();
  }

  private async follow(address: string, signal: AbortSignal): Promise<void> {
    const { pace } = this.app;
    pace.expects(address, FOLLOWED);
    try {
      await readAccount(this.app, {
        venue: this.app.venue.for(FOLLOWING, (points) => pace.paid(address, points), signal),
        address,
        until: await this.app.venue.now(FOLLOWING),
      });
    } catch (err) {
      if (signal.aborted) return;
      this.app.log.warn({ err: String(err) }, 'a followed address was not read; the next round tries again');
      // Not at once again: the venue may be asking for a pause.
      await this.app
        .sql`UPDATE accounts SET last_read_at = now() - make_interval(secs => ${this.app.settings.followSeconds / 2}) WHERE address = ${address}`;
    } finally {
      pace.done(address);
    }
  }

  private async build(job: Job, signal: AbortSignal): Promise<void> {
    const { address, askedFrom } = job;
    const reading = readingOf(address, askedFrom);
    try {
      await buildRecord(this.app, job, signal);
      this.app.pace.done(reading);
      this.failures.delete(reading);
      this.app.log.info({ record: job.id }, 'record ready');
    } catch (err) {
      if (signal.aborted || err instanceof StoppedError) {
        this.app.pace.done(reading);
        this.failures.delete(reading);
        return this.app.log.info({ record: job.id }, 'the reading has stopped: its record is deleted');
      }
      const before = this.failures.get(reading);
      const count = (before?.count ?? 0) + 1;
      const says = err instanceof UnreadableError ? err.message : '';
      const unreadable = { says, times: says !== '' && before?.unreadable.says === says ? before.unreadable.times + 1 : 1 };
      const isStuck = says !== '' && unreadable.times >= MAX_UNREADABLE;
      if (err instanceof VenueError && count < MAX_VENUE_FAILURES && !isStuck) {
        const wait = Math.min(60_000, 1_000 * 2 ** Math.min(count, 6));
        this.failures.set(reading, { count, retryAt: ticks() + wait, unreadable });
        await this.app.sql`UPDATE records SET step = 'waiting for Hyperliquid'
          WHERE state = 'reading' AND address = ${address} AND COALESCE(asked_from_ms, -1) = ${askedFrom ?? -1}`;
        this.app.log.warn({ record: job.id, count, err: err.message }, 'the venue did not answer; carrying on later');
        return;
      }
      this.app.pace.done(reading);
      this.failures.delete(reading);
      await forgetReading(this.app.sql, job);
      const failure: { code: FailureCode; says: string } =
        err instanceof Failure
          ? { code: err.code, says: err.message }
          : isStuck
            ? {
                code: 'trader_record.venue_unreadable',
                says: `Hyperliquid lists something for this address that cannot be right, and does so each time (${says}). So nothing was signed. Ask again when it has corrected that.`,
              }
            : err instanceof VenueError
              ? {
                  code: 'trader_record.venue_unavailable',
                  says: 'Hyperliquid was too busy, or did not answer for a long time. That says nothing about this address. What was read is kept: ask again later.',
                }
              : { code: 'trader_record.internal', says: 'Something went wrong on our side. Nothing was signed.' };
      this.app.log.warn({ record: job.id, err: err instanceof Error ? (err.stack ?? err.message) : String(err) }, 'record failed');
      // What failed wants nothing any more. Others who want this address followed keep it that way.
      await this.app.sql`UPDATE records SET state = 'failed', step = 'failed', finished_at = now(), follows = false,
        failure = ${this.app.sql.json(failure)} WHERE state = 'reading' AND address = ${address} AND COALESCE(asked_from_ms, -1) = ${askedFrom ?? -1}`;
    }
  }
}
