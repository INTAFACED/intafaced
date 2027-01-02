import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { ScanSeen } from '@intafaced/conditions/scan-match';
import type { ScanAsk } from '@intafaced/contracts/scan-rules';
import { scanAskSchema } from '@intafaced/contracts/notify-scan-procedures';

/** A message that is decided and may not have gone out yet. */
export interface ScanMessage {
  readonly key: string;
  readonly titleKey: string;
  readonly bodyKey: string;
  readonly params: Readonly<Record<string, string>>;
  readonly href: string;
}
/** What the looks leave behind. */
export interface ScanState extends ScanSeen {
  /** When its messages went out in the last day, the oldest first. */
  readonly rings: readonly number[];
  readonly rang: { readonly at: number; readonly symbols: readonly string[] } | null;
  readonly unsent: ScanMessage | null;
}
export interface KeptScan {
  readonly id: string;
  readonly userId: string;
  readonly scanId: string;
  readonly name: string;
  readonly ask: ScanAsk;
  readonly active: boolean;
  readonly state: ScanState;
  /** Counts every change. Whoever looked at an older one writes nothing. */
  readonly rev: number;
  /** When this watch began: one that goes on after a pause, or is asked anew, begins then. */
  readonly createdAt: Date;
  readonly checkedAt: Date | null;
}
export const FRESH: ScanState = { outside: [], told: {}, rings: [], rang: null, unsent: null };

export interface ScanStore {
  list(userId: string): Promise<readonly KeptScan[]>;
  active(): Promise<readonly KeptScan[]>;
  /** Null: they have as many as they may have. The same scan again begins anew. */
  put(scan: Pick<KeptScan, 'userId' | 'scanId' | 'name' | 'ask'>, most: number): Promise<KeptScan | null>;
  /** One that goes on begins anew, so nothing that happened in between rings. Null: it is gone. */
  setActive(userId: string, id: string, active: boolean): Promise<KeptScan | null>;
  remove(userId: string, id: string): Promise<boolean>;
  /** False: it was changed, paused or removed since it was read, and nothing may be told of that look. */
  looked(scan: KeptScan, state: ScanState, at: Date): Promise<boolean>;
}

const seenSchema = z.object({ outside: z.array(z.string()), told: z.record(z.string(), z.number()) });
const stateSchema = seenSchema.extend({
  rings: z.array(z.number()),
  rang: z.object({ at: z.number(), symbols: z.array(z.string()) }).nullable(),
  unsent: z
    .object({
      key: z.string(),
      titleKey: z.string(),
      bodyKey: z.string(),
      params: z.record(z.string(), z.string()),
      href: z.string(),
    })
    .nullable(),
});
const rowSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  scan_id: z.string(),
  name: z.string(),
  ask: scanAskSchema,
  active: z.boolean(),
  state: stateSchema,
  rev: z.coerce.number(),
  created_at: z.coerce.date(),
  checked_at: z.coerce.date().nullable(),
});
/** A row this version can't read is left alone and shown to nobody. */
function scansOf(rows: readonly unknown[]): KeptScan[] {
  return rows.flatMap((raw) => {
    const row = rowSchema.safeParse(raw);
    if (!row.success) return [];
    const { id, name, ask, active, state, rev } = row.data;
    return [
      {
        id,
        userId: row.data.user_id,
        scanId: row.data.scan_id,
        name,
        ask,
        active,
        state,
        rev,
        createdAt: row.data.created_at,
        checkedAt: row.data.checked_at,
      },
    ];
  });
}

export class PostgresScanStore implements ScanStore {
  constructor(private readonly sql: Sql) {}

  async list(userId: string) {
    return scansOf(await this.sql`SELECT * FROM notify.watched_scans WHERE user_id = ${userId} ORDER BY name, id LIMIT 100`);
  }

  async active() {
    return scansOf(await this.sql`SELECT * FROM notify.watched_scans WHERE active ORDER BY created_at`);
  }

  async put({ userId, scanId, name, ask }: Pick<KeptScan, 'userId' | 'scanId' | 'name' | 'ask'>, most: number) {
    return this.sql.begin(async (tx) => {
      // Two presses at once are counted one after the other.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`watched_scans ${userId}`}, 0))`;
      const others = await tx<{ n: string }[]>`
        SELECT count(*) AS n FROM notify.watched_scans WHERE user_id = ${userId} AND scan_id <> ${scanId}`;
      if (Number(others[0]?.n ?? 0) >= most) return null;
      const rows = await tx`
        INSERT INTO notify.watched_scans (id, user_id, scan_id, name, ask, state)
        VALUES (${randomUUID()}, ${userId}, ${scanId}, ${name}, ${JSON.stringify(ask)}::text::jsonb, ${JSON.stringify(FRESH)}::text::jsonb)
        ON CONFLICT (user_id, scan_id) DO UPDATE
        SET name = EXCLUDED.name, ask = EXCLUDED.ask, active = true, state = EXCLUDED.state, checked_at = NULL, created_at = now(),
          rev = notify.watched_scans.rev + 1
        RETURNING *`;
      return scansOf(rows)[0] ?? null;
    });
  }

  async setActive(userId: string, id: string, active: boolean) {
    const rows = await this.sql`
      UPDATE notify.watched_scans
      SET active = ${active}, rev = rev + 1,
        state = CASE WHEN ${active} AND NOT active THEN state || ${JSON.stringify({ outside: [], told: {}, unsent: null })}::text::jsonb ELSE state END,
        created_at = CASE WHEN ${active} AND NOT active THEN now() ELSE created_at END,
        checked_at = CASE WHEN ${active} AND NOT active THEN NULL ELSE checked_at END
      WHERE id = ${id} AND user_id = ${userId}
      RETURNING *`;
    return scansOf(rows)[0] ?? null;
  }

  async remove(userId: string, id: string) {
    const rows = await this.sql`DELETE FROM notify.watched_scans WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
    return rows.length > 0;
  }

  async looked({ id, rev }: KeptScan, state: ScanState, at: Date) {
    const rows = await this.sql`
      UPDATE notify.watched_scans SET state = ${JSON.stringify(state)}::text::jsonb, checked_at = ${at}, rev = rev + 1
      WHERE id = ${id} AND rev = ${rev} AND active
      RETURNING id`;
    return rows.length > 0;
  }
}
