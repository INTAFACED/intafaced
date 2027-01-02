import { setTimeout as sleep } from 'node:timers/promises';
import type { EventBus } from '@intafaced/events';
import { toAmount } from '@intafaced/money-contract';
import type { App } from './app.js';
import type { Db } from './db.js';
import { onePerson } from './said.js';

const AT_ONCE = 50;
/** So much later than it was asked for its owner can hear of a raise, and it still counts from when it said. */
const LATE_MS = 60_000;
interface NoticeRow {
  readonly key: string;
  readonly user_id: string;
  readonly kind: 'got' | 'came_back' | 'higher_limit' | 'payments_on' | 'card_asks';
  readonly units: string | null;
  readonly holds_from: Date | null;
  readonly at: Date;
}
type Notice = Pick<NoticeRow, 'key' | 'user_id' | 'kind'> & { readonly units?: bigint | null; readonly from?: Date };

/** Written in the same transaction as what it tells of, so that neither is ever there without the other. */
export const notice = (tx: Db, { key, user_id, kind, units = null, from }: Notice) => tx`
  INSERT INTO notices (key, user_id, kind, units, holds_from) VALUES (${key}, ${user_id}, ${kind}, ${units?.toString() ?? null}, ${from ?? null})
  ON CONFLICT (key) DO NOTHING`;

/** Whether the raise of `p` is the one that the notice `n` tells of. */
const itsRaise = (db: Db) => db`
  n.kind = 'higher_limit' AND p.user_id = n.user_id AND date_trunc('milliseconds', p.next_from) = date_trunc('milliseconds', n.holds_from)`;
const waits = (db: Db) => db`EXISTS (SELECT 1 FROM payers p WHERE ${itsRaise(db)})`;

/**
 * Hands on what people have to hear. svc-notify makes one line among their notices of each. What didn't get away stays
 * in the table and goes later. One that goes twice has the same key, so nobody hears it twice. Nothing waits for it: no payment, and no look at the network.
 */
export class Teller {
  private going = false;
  private round: Promise<void> = Promise.resolve();
  private readonly ends = new AbortController();
  constructor(
    private readonly app: App,
    /** Rejects while the events can't be reached. */
    private readonly bus: () => Promise<Pick<EventBus, 'publish'>>,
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
      const wait = await this.tell().then(
        () => this.everyMs,
        (err: unknown) => {
          this.app.log.warn({ err }, 'a notice did not get away; it is tried again');
          return this.everyMs * 5;
        },
      );
      await sleep(wait, undefined, { signal: this.ends.signal }).catch(() => undefined);
    }
  }

  /** Says how many went. After a day it is no news any more, except of a raise that still waits: that one counts only once its owner was told. */
  async tell(): Promise<number> {
    const { sql } = this.app;
    const rows = await sql<NoticeRow[]>`
      SELECT * FROM notices n WHERE told_at IS NULL AND (at > now() - interval '1 day' OR ${waits(sql)}) ORDER BY at, key LIMIT ${AT_ONCE}`;
    if (rows.length === 0) return 0;
    const bus = await this.bus();
    for (const row of rows) {
      const one = row.kind === 'higher_limit' ? await this.inTime(row) : row;
      if (one === null) continue;
      const { key, user_id: userId, kind, units, holds_from: from, at } = one;
      const amount = units === null ? null : toAmount(BigInt(units));
      await bus.publish(
        'moneyNotice',
        { noticeKey: key, userId, kind, amount, holdsFrom: from?.toISOString() ?? null, at: at.toISOString() },
        { idempotencyKey: key },
      );
      await sql.begin(async (tx) => {
        await onePerson(tx, userId);
        await tx`UPDATE payers p SET next_told = clock_timestamp() FROM notices n WHERE n.key = ${key} AND p.next_told IS NULL AND ${itsRaise(tx)}`;
        await tx`UPDATE notices SET told_at = clock_timestamp() WHERE key = ${key}`;
      });
    }
    return rows.length;
  }

  /** A raise whose owner hears of it late waits all of its time from now on, so that they have as long to stop it. Null: somebody else told it. */
  private async inTime({ key, user_id: userId }: NoticeRow): Promise<NoticeRow | null> {
    return this.app.sql.begin(async (tx) => {
      await onePerson(tx, userId);
      const [row] = await tx<(NoticeRow & { now: Date; waits: boolean })[]>`
        SELECT n.*, clock_timestamp() AS now, ${waits(tx)} AS waits FROM notices n WHERE key = ${key} AND told_at IS NULL FOR UPDATE`;
      if (row === undefined) return null;
      if (!row.waits || row.holds_from === null || row.now.getTime() - row.at.getTime() <= LATE_MS) return row;
      const from = new Date(row.now.getTime() + row.holds_from.getTime() - row.at.getTime());
      await tx`UPDATE payers p SET next_from = ${from} FROM notices n WHERE n.key = ${key} AND ${itsRaise(tx)}`;
      // Another time is another notice, should the first one have gone out after all.
      const [moved] = await tx<NoticeRow[]>`
        UPDATE notices SET key = ${`limit:${userId}:${from.toISOString()}`}, holds_from = ${from}, at = ${row.now} WHERE key = ${key} RETURNING *`;
      return moved ?? null;
    });
  }
}
