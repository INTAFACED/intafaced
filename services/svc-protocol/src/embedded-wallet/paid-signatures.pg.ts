import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  exitKeyStart,
  oldPlaces,
  roomFor,
  sureOf,
  type PaidSignatureInput,
  type PaidSignaturesOf,
  type PaidSignatureRoom,
  type PaidSignatureStore,
  type PaidSignaturesUsed,
  type PaidSignatureTake,
} from './paid-signatures.js';

const CountRow = z.object({ n: z.number().int() });
const count = z.number().int();
const UsedRow = z.object({
  count,
  all: count,
  person: count,
  open: count,
  exits: count,
  openExits: count,
  sureUsed: count,
});
const PlaceRow = z.object({ held_until: z.coerce.date().nullable() });

const usedOf = async (sql: Sql | TransactionSql, { userId, month, at, sure }: PaidSignaturesOf): Promise<PaidSignaturesUsed> => {
  const [row] = UsedRow.array().parse(
    await sql`
      WITH places AS (
        SELECT
          user_id = ${userId} AS mine,
          user_id,
          starts_with(key, 'paid-signature:' || user_id || ':exit:') AS way_out,
          held_until IS NULL AS made,
          held_until > ${at.toISOString()} AS open
        FROM protocol.paid_signatures
        WHERE month = ${month}
      )
      SELECT
        count(*) FILTER (WHERE made)::int AS "count",
        count(*) FILTER (WHERE made AND NOT way_out)::int AS "all",
        count(*) FILTER (WHERE mine AND made AND NOT way_out)::int AS "person",
        count(*) FILTER (WHERE mine AND open AND NOT way_out)::int AS "open",
        count(*) FILTER (WHERE mine AND made AND way_out)::int AS "exits",
        count(*) FILTER (WHERE mine AND open AND way_out)::int AS "openExits",
        (
          SELECT coalesce(sum(least(n, ${sure}::int)), 0)::int
          FROM (SELECT count(*) AS n FROM places WHERE made AND NOT way_out AND NOT mine GROUP BY user_id) others
        ) AS "sureUsed"
      FROM places`,
  );
  if (!row) throw new Error('protocol.paid_signatures could not be counted');
  return row;
};

export class PostgresPaidSignatureStore implements PaidSignatureStore {
  constructor(private readonly sql: Sql) {}

  async take(input: PaidSignatureInput, room: PaidSignatureRoom): Promise<PaidSignatureTake> {
    const { key, userId, month, at, heldUntil = null } = input;
    const exit = key.startsWith(exitKeyStart(userId));
    return this.sql.begin(async (tx): Promise<PaidSignatureTake> => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`protocol.paid_signatures:${month}`}))`;
      await tx`DELETE FROM protocol.paid_signatures WHERE user_id = ${userId} AND held_until <= ${oldPlaces(at).toISOString()}`;
      const now = await usedOf(tx, { userId, month, at, sure: sureOf(room) });
      const lane = exit ? { exits: now.exits + now.openExits } : {};
      const [there] = PlaceRow.array().parse(
        await tx`SELECT held_until FROM protocol.paid_signatures WHERE key = ${key} AND month = ${month}`,
      );
      const stands = there !== undefined && (there.held_until === null || there.held_until > at);
      if (stands && (there.held_until === null || heldUntil)) return { counted: false, refused: false, count: now.count, ...lane };
      const refusedBy = stands ? null : roomFor(exit, now, room);
      if (refusedBy) return { counted: false, refused: true, refusedBy, count: now.count, ...lane };
      await tx`
        INSERT INTO protocol.paid_signatures (key, user_id, month, created_at, held_until)
        VALUES (${key}, ${userId}, ${month}, ${at.toISOString()}, ${heldUntil?.toISOString() ?? null})
        ON CONFLICT (key, month) DO UPDATE SET created_at = excluded.created_at, held_until = excluded.held_until`;
      return {
        counted: true,
        refused: false,
        count: now.count + (heldUntil ? 0 : 1),
        ...(exit ? { exits: now.exits + now.openExits + (stands ? 0 : 1) } : {}),
      };
    });
  }

  async made(userId: string, keys: readonly string[]): Promise<boolean> {
    const rows = await this.sql`
      UPDATE protocol.paid_signatures SET held_until = NULL
      WHERE user_id = ${userId} AND key IN ${this.sql([...keys])}
      RETURNING key`;
    return rows.length > 0;
  }

  used(of: PaidSignaturesOf) {
    return usedOf(this.sql, of);
  }

  async count(month: string) {
    const [row] = CountRow.array().parse(
      await this.sql`SELECT count(*)::int AS n FROM protocol.paid_signatures WHERE month = ${month} AND held_until IS NULL`,
    );
    return row?.n ?? 0;
  }
}
