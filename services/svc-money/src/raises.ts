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
/** So much later than it was handed on they can hear of it, and it still counts from when it said. */
const LATE_MS = 2 * MINUTE;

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
    if (row.next_told === null) return;
    const more = await stillWaits(app, userId, row, askedAt(said.next)).catch((err: unknown) => {
      app.log.warn({ err }, 'nobody could say whether somebody heard of their raise, so their lower limit goes on');
      return 'unknown' as const;
    });
    if (more === 'unknown') return;
    if (more !== null)
      return void (await onlyIt(app, userId, row, async (tx) => {
        const { from, second } = more;
        await tx`UPDATE payers SET next_from = ${from}, next_told = NULL, next_second = ${second} WHERE user_id = ${userId}`;
        // What they were told named a day too early.
        const units = said.next?.day ?? app.most.day;
        await notice(tx, { key: `limit:${userId}:${from.toISOString()}`, user_id: userId, kind: 'higher_limit', units, from });
      }));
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
/** What a raise whose day is over waits for all the same, because its owner hadn't that day to stop it. Null: nothing. Fails where nobody can say. */
async function stillWaits(app: App, userId: string, row: PayerRow & { readonly now: Date }, asked: number) {
  if (app.ways === null || row.next_told === null) return null;
  const told = row.next_told.getTime();
  // Another raise since would have to be told of anew, so the newest one they were told is of this one.
  const [one] = await app.sql<{ key: string }[]>`
    SELECT key FROM notices WHERE user_id = ${userId} AND kind = 'higher_limit' AND told_at IS NOT NULL ORDER BY at DESC LIMIT 1`;
  // Handed on isn't heard: svc-notify can have been away since, or have got through to nobody.
  const since = one === undefined ? null : await app.ways.heard(userId, one.key);
  if (since === null) return { from: new Date(row.now.getTime() + DAY_MS), second: row.next_second };
  if (since.getTime() > told + LATE_MS) return { from: new Date(since.getTime() + DAY_MS), second: row.next_second };
  // One that went while the notice was still on its way heard nothing either, so this waits its second day then.
  const unheard = !row.next_second && (await app.ways.gone(userId, new Date(asked - DAY_MS), new Date(told + TOLD_MS)));
  return unheard ? { from: new Date(row.now.getTime() + DAY_MS), second: true } : null;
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
