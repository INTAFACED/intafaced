import { setTimeout as sleep } from 'node:timers/promises';
import type { EventBus } from '@intafaced/events';
import type { App } from './app.js';
import type { Db } from './db.js';

const AT_ONCE = 50;
interface NoticeRow {
  readonly key: string;
  readonly user_id: string;
  readonly kind: 'paid_into_asked' | 'paid_into_counts' | 'links_paused';
  readonly ask: string | null;
  readonly at: Date;
}
type Notice = Pick<NoticeRow, 'key' | 'user_id' | 'kind'> & { readonly ask?: string };

/** Written in the same transaction as what it tells of, so that neither is ever there without the other. */
export const notice = (tx: Db, { key, user_id, kind, ask }: Notice) => tx`
  INSERT INTO notices (key, user_id, kind, ask) VALUES (${key}, ${user_id}, ${kind}, ${ask ?? null})
  ON CONFLICT (key) DO NOTHING`;

/**
 * Hands on to svc-notify what sellers have to hear, as the one of svc-money does. What didn't get away stays in the table and goes later. One that goes
 * twice has the same key, so nobody hears it twice.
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

  /** Says how many went. After a day it is no news any more, but for a wallet that waits: that one counts only once its owner was told. */
  async tell(): Promise<number> {
    const { sql } = this.app;
    const rows = await sql<
      NoticeRow[]
    >`SELECT * FROM notices WHERE told_at IS NULL AND (at > now() - interval '1 day' OR ask IS NOT NULL) ORDER BY at, key LIMIT ${AT_ONCE}`;
    if (rows.length === 0) return 0;
    const bus = await this.bus();
    for (const { key, user_id: userId, kind, ask, at } of rows) {
      const from = ask === null ? null : await this.dayOf(ask);
      await bus.publish(
        'moneyNotice',
        { noticeKey: key, userId, kind, amount: null, holdsFrom: from?.toISOString() ?? null, at: at.toISOString() },
        { idempotencyKey: key },
      );
      await sql`UPDATE notices SET told_at = now() WHERE key = ${key}`;
    }
    return rows.length;
  }
  /** Whoever hears of it late has the same day to stop it. Some minutes are no delay. */
  private async dayOf(ask: string): Promise<Date | null> {
    const [row] = await this.app.sql<{ counts_at: Date }[]>`
      UPDATE paid_into_asks SET counts_at = CASE WHEN ended_at IS NULL THEN greatest(counts_at, now() + interval '23 hours 50 minutes') ELSE counts_at END
      WHERE id = ${ask} RETURNING counts_at`;
    return row?.counts_at ?? null;
  }
}
