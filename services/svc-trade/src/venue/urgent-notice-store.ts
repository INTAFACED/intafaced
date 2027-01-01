import type { Sql } from 'postgres';
import { z } from 'zod';
import type { UrgentDangerBucket } from './urgent-notice-math.js';

export interface UrgentAccount {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
}

export interface UrgentRead {
  readonly owner: string;
  readonly subAccount: string | null;
  readonly open: boolean;
  readonly positionsReadAt: Date;
  readonly ordersReadAt: Date | null;
  readonly fingerprint: string;
}

export interface UrgentMark {
  readonly crossing: number;
  readonly armed: boolean;
  /** How near a forced close was when it was last told (`nearnessOf`). 1 for every other danger. */
  readonly step: number;
  readonly readAt: Date;
}

export interface UrgentMarkTarget extends UrgentAccount {
  readonly symbol: string;
  readonly danger: UrgentDangerBucket | 'unwatched';
}

export interface UrgentMarkRecord extends UrgentMarkTarget {
  readonly mark: UrgentMark;
}

export interface UrgentNoticeStore {
  reads(venueId: string): Promise<readonly UrgentRead[]>;
  setRead(venueId: string, read: UrgentRead): Promise<void>;
  marksForAccount(account: UrgentAccount): Promise<readonly UrgentMarkRecord[]>;
  setMark(target: UrgentMarkTarget, mark: UrgentMark): Promise<void>;
}

const SUB_MAIN = '-';

const readKey = (venueId: string, owner: string, subAccount: string | null) =>
  `${venueId}|${owner.toLowerCase()}|${subAccount ?? SUB_MAIN}`;

const markKey = (t: UrgentMarkTarget) =>
  `${t.userId}|${t.venueId}|${t.owner.toLowerCase()}|${t.subAccount ?? SUB_MAIN}|${t.symbol}|${t.danger}`;

export class InMemoryUrgentNoticeStore implements UrgentNoticeStore {
  private readonly lastReads = new Map<string, { venueId: string; read: UrgentRead }>();
  private readonly rows = new Map<string, UrgentMarkRecord>();

  async reads(venueId: string) {
    return [...this.lastReads.values()].filter((r) => r.venueId === venueId).map((r) => r.read);
  }

  async setRead(venueId: string, read: UrgentRead) {
    const normalized: UrgentRead = { ...read, owner: read.owner.toLowerCase() };
    this.lastReads.set(readKey(venueId, normalized.owner, normalized.subAccount), { venueId, read: normalized });
  }

  async marksForAccount(a: UrgentAccount) {
    const owner = a.owner.toLowerCase();
    return [...this.rows.values()].filter(
      (r) => r.userId === a.userId && r.venueId === a.venueId && r.owner === owner && r.subAccount === a.subAccount,
    );
  }

  async setMark(target: UrgentMarkTarget, mark: UrgentMark) {
    const normalized: UrgentMarkTarget = { ...target, owner: target.owner.toLowerCase() };
    this.rows.set(markKey(normalized), { ...normalized, mark });
  }
}

const ReadRow = z
  .object({
    owner: z.string(),
    sub_account: z.string(),
    open: z.boolean(),
    positions_read_at: z.date(),
    orders_read_at: z.date().nullable(),
    fingerprint: z.string(),
  })
  .transform((r): UrgentRead => ({
    owner: r.owner,
    subAccount: r.sub_account === SUB_MAIN ? null : r.sub_account,
    open: r.open,
    positionsReadAt: r.positions_read_at,
    ordersReadAt: r.orders_read_at,
    fingerprint: r.fingerprint,
  }));

const MarkRow = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  sub_account: z.string(),
  symbol: z.string(),
  danger: z.enum(['forced_close', 'unprotected', 'unwatched']),
  crossing: z.number().int(),
  armed: z.boolean(),
  step: z.number().int(),
  read_at: z.date(),
});

export class SqlUrgentNoticeStore implements UrgentNoticeStore {
  constructor(readonly sql: Sql) {}

  async reads(venueId: string) {
    return ReadRow.array().parse(
      await this.sql`
        SELECT owner, sub_account, open, positions_read_at, orders_read_at, fingerprint
        FROM trade.user_venue_urgent_reads
        WHERE venue_id = ${venueId}`,
    );
  }

  async setRead(venueId: string, r: UrgentRead) {
    await this.sql`
      INSERT INTO trade.user_venue_urgent_reads (venue_id, owner, sub_account, open, positions_read_at, orders_read_at, fingerprint)
      VALUES (${venueId}, ${r.owner.toLowerCase()}, ${r.subAccount ?? SUB_MAIN}, ${r.open}, ${r.positionsReadAt}, ${r.ordersReadAt}, ${r.fingerprint})
      ON CONFLICT (venue_id, owner, sub_account) DO UPDATE SET
        open = EXCLUDED.open,
        positions_read_at = EXCLUDED.positions_read_at,
        orders_read_at = EXCLUDED.orders_read_at,
        fingerprint = EXCLUDED.fingerprint`;
  }

  async marksForAccount(a: UrgentAccount) {
    const rows = MarkRow.array().parse(
      await this.sql`
        SELECT user_id, venue_id, owner, sub_account, symbol, danger, crossing, armed, step, read_at
        FROM trade.user_venue_urgent_marks
        WHERE user_id = ${a.userId} AND venue_id = ${a.venueId}
          AND owner = ${a.owner.toLowerCase()} AND sub_account = ${a.subAccount ?? SUB_MAIN}`,
    );
    return rows.map((r) => ({
      userId: r.user_id,
      venueId: r.venue_id,
      owner: r.owner,
      subAccount: r.sub_account === SUB_MAIN ? null : r.sub_account,
      symbol: r.symbol,
      danger: r.danger,
      mark: { crossing: r.crossing, armed: r.armed, step: r.step, readAt: r.read_at },
    }));
  }

  async setMark(target: UrgentMarkTarget, m: UrgentMark) {
    await this.sql`
      INSERT INTO trade.user_venue_urgent_marks
        (user_id, venue_id, owner, sub_account, symbol, danger, crossing, armed, step, read_at)
      VALUES (${target.userId}, ${target.venueId}, ${target.owner.toLowerCase()}, ${target.subAccount ?? SUB_MAIN},
        ${target.symbol}, ${target.danger}, ${m.crossing}, ${m.armed}, ${m.step}, ${m.readAt})
      ON CONFLICT (user_id, venue_id, owner, sub_account, symbol, danger) DO UPDATE SET
        crossing = EXCLUDED.crossing,
        armed = EXCLUDED.armed,
        step = EXCLUDED.step,
        read_at = EXCLUDED.read_at`;
  }
}
