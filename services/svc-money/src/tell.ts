import { setTimeout as sleep } from 'node:timers/promises';
import type { EventBus } from '@intafaced/events';
import { toAmount } from '@intafaced/money-contract';
import type { App } from './app.js';
import type { Db } from './db.js';

const AT_ONCE = 50;
interface NoticeRow {
  readonly key: string;
  readonly user_id: string;
  readonly kind: 'got' | 'came_back' | 'higher_limit' | 'payments_on';
  readonly units: string | null;
  readonly holds_from: Date | null;
  readonly at: Date;
}
type Notice = Pick<NoticeRow, 'key' | 'user_id' | 'kind'> & { readonly units?: bigint | null; readonly from?: Date };

/** Written in the same transaction as what it tells of, so that neither is ever there without the other. */
export const notice = (tx: Db, { key, user_id, kind, units = null, from }: Notice) => tx`
  INSERT INTO notices (key, user_id, kind, units, holds_from) VALUES (${key}, ${user_id}, ${kind}, ${units?.toString() ?? null}, ${from ?? null})
  ON CONFLICT (key) DO NOTHING`;

/**
 * Hands on what people have to hear. svc-notify makes one line among their notices of each, and a push where they allowed one. What didn't get away stays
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

  /** Says how many went. After a day it is no news any more. */
  async tell(): Promise<number> {
    const { sql } = this.app;
    const rows = await sql<
      NoticeRow[]
    >`SELECT * FROM notices WHERE told_at IS NULL AND at > now() - interval '1 day' ORDER BY at, key LIMIT ${AT_ONCE}`;
    if (rows.length === 0) return 0;
    const bus = await this.bus();
    for (const { key, user_id: userId, kind, units, holds_from: from, at } of rows) {
      const amount = units === null ? null : toAmount(BigInt(units));
      await bus.publish(
        'moneyNotice',
        { noticeKey: key, userId, kind, amount, holdsFrom: from?.toISOString() ?? null, at: at.toISOString() },
        { idempotencyKey: key },
      );
      await sql`UPDATE notices SET told_at = now() WHERE key = ${key}`;
    }
    return rows.length;
  }
}
