import { setTimeout as sleep } from 'node:timers/promises';
import { askedAt, DAY_MS, ripe } from '@intafaced/money-contract/rules';
import type { App } from './app.js';
import type { Db } from './db.js';
import { onePerson, saidOf, type PayerRow } from './said.js';
import { notice } from './tell.js';

const AT_ONCE = 20;
const MINUTE = 60_000;
/** So long the notice of a raise can be on its way to somebody, if it goes badly. */
const TOLD_MS = 60 * MINUTE;

/** Whether its owner lost a device or an address just before, on which they would have heard of a raise. Where nobody can say, that is so. */
export async function wentBefore(app: App, userId: string, now: number): Promise<boolean> {
  return (
    app.ways?.gone(userId, new Date(now - DAY_MS), new Date(now + MINUTE)).catch((err: unknown) => {
      app.log.warn({ err }, 'nobody could say whether a device or an address of somebody went, so their raise waits two days');
      return true;
    }) ?? false
  );
}

/**
 * A raise of somebody's own limit that waits: begun once its day is over, or ended by whatever stopped their account since they asked. Who knows that is
 * asked outside of every lock, so nothing of theirs waits for it. `dueOnly`: nobody is asked before its day is over. Without an answer the lower limit
 * goes on, and it is asked again later. Nor does it count for an owner who hasn't been told of it: nobody could have stopped it.
 */
export async function settleRaise(app: App, userId: string, { dueOnly = false } = {}): Promise<void> {
  const [row] = await app.sql<(PayerRow & { now: Date })[]>`
    SELECT *, clock_timestamp() AS now FROM payers WHERE user_id = ${userId} AND next_from IS NOT NULL`;
  if (row === undefined || row.next_from === null || (dueOnly && row.next_from > row.now)) return;
  // Its day was over before this was asked, so a freeze that comes only after the answer ends nothing any more.
  const stopped = await app.freeze.paused(userId).catch((err: unknown) => {
    app.log.warn({ err }, 'nobody could say whether an account was stopped, so its lower limit goes on');
    return null;
  });
  if (stopped === null) return;
  const said = saidOf(row);
  const then = ripe(said, row.now.getTime(), { now: stopped.now, changedAt: stopped.changedAt?.getTime() ?? null });
  if (then.next !== null || said.next === null) return;
  // It would count now.
  if (app.tells && then.day !== said.day) {
    const told = row.next_told?.getTime();
    if (told === undefined) return;
    if (app.ways !== null && !row.next_second) {
      // One that went while the notice was still on its way heard nothing either, so this waits its second day then.
      const unheard = await app.ways.gone(userId, new Date(askedAt(said.next) - DAY_MS), new Date(told + TOLD_MS)).catch((err: unknown) => {
        app.log.warn({ err }, 'nobody could say whether a device or an address of somebody went, so their lower limit goes on');
        return null;
      });
      if (unheard === null) return;
      if (unheard)
        return void (await onlyIt(app, userId, row, async (tx) => {
          const from = new Date(row.now.getTime() + DAY_MS);
          await tx`UPDATE payers SET next_from = ${from}, next_told = NULL, next_second = true WHERE user_id = ${userId}`;
          // What they were told named a day too early.
          const units = said.next?.day ?? app.most.day;
          await notice(tx, { key: `limit:${userId}:${from.toISOString()}`, user_id: userId, kind: 'higher_limit', units, from });
        }));
    }
  }
  await onlyIt(
    app,
    userId,
    row,
    (tx) => tx`
      UPDATE payers SET day_units = ${then.day?.toString() ?? null}, next_units = NULL, next_from = NULL, next_asked = NULL, next_told = NULL,
        next_second = false WHERE user_id = ${userId}`,
  );
}
/** Only this very raise: another one can have taken its place since. */
async function onlyIt(app: App, userId: string, row: PayerRow, change: (tx: Db) => Promise<unknown>): Promise<void> {
  await app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const [same] = await tx`
      SELECT 1 AS here FROM payers
      WHERE user_id = ${userId} AND date_trunc('milliseconds', next_from) = ${row.next_from} AND next_units IS NOT DISTINCT FROM ${row.next_units}
        AND day_units IS NOT DISTINCT FROM ${row.day_units} FOR UPDATE`;
    if (same !== undefined) await change(tx);
  });
}

/** So that a raise counts also where nobody of the app is open: a till asks within half a second, and can't wait for another service. */
export class Raises {
  private going = false;
  private round: Promise<void> = Promise.resolve();
  private readonly ends = new AbortController();
  constructor(
    private readonly app: App,
    private readonly everyMs = 2_000,
  ) {}

  start(): void {
    this.going = true;
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    this.ends.abort();
    await this.round;
  }
  private async run(): Promise<void> {
    while (this.going) {
      await this.look().catch((err: unknown) => this.app.log.warn({ err }, 'raised limits could not be read'));
      await sleep(this.everyMs, undefined, { signal: this.ends.signal }).catch(() => undefined);
    }
  }
  /** In no order, so that some about whom nobody gets an answer hold up none of the others. */
  async look(): Promise<void> {
    const due = await this.app.sql<{ user_id: string }[]>`
      SELECT user_id FROM payers WHERE next_from <= clock_timestamp() AND (next_told IS NOT NULL OR ${!this.app.tells}) ORDER BY random() LIMIT ${AT_ONCE}`;
    await Promise.all(due.map((row) => settleRaise(this.app, row.user_id, { dueOnly: true })));
  }
}
