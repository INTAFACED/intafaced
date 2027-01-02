import { setTimeout as sleep } from 'node:timers/promises';
import { ripe } from '@intafaced/money-contract/rules';
import type { App } from './app.js';
import { onePerson, saidOf, type PayerRow } from './said.js';

const AT_ONCE = 20;

/**
 * A raise of somebody's own limit that waits: begun once its day is over, or ended by whatever stopped their account since they asked. Who knows that is
 * asked outside of every lock, so nothing of theirs waits for it. `dueOnly`: nobody is asked before its day is over. Without an answer the lower limit
 * goes on, and it is asked again later.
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
  const then = ripe(saidOf(row), row.now.getTime(), { now: stopped.now, changedAt: stopped.changedAt?.getTime() ?? null });
  if (then.next !== null) return;
  await app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    // Only this very raise: another one can have taken its place since.
    await tx`
      UPDATE payers SET day_units = ${then.day?.toString() ?? null}, next_units = NULL, next_from = NULL
      WHERE user_id = ${userId} AND date_trunc('milliseconds', next_from) = ${row.next_from} AND next_units IS NOT DISTINCT FROM ${row.next_units}
        AND day_units IS NOT DISTINCT FROM ${row.day_units}`;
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
      SELECT user_id FROM payers WHERE next_from <= clock_timestamp() ORDER BY random() LIMIT ${AT_ONCE}`;
    await Promise.all(due.map((row) => settleRaise(this.app, row.user_id, { dueOnly: true })));
  }
}
