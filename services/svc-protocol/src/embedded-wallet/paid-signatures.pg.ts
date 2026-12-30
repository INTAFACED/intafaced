import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  exitKeyStart,
  sureOf,
  taken,
  type PaidSignatureInput,
  type PaidSignaturesOf,
  type PaidSignatureRoom,
  type PaidSignatureStore,
  type PaidSignaturesUsed,
  type PaidSignatureTake,
} from './paid-signatures.js';

const CountRow = z.object({ n: z.number().int() });
const count = z.number().int();
const UsedRow = z.object({ count, all: count, person: count, sureUsed: count });

const usedOf = async (sql: Sql | TransactionSql, { userId, month, sure, exits }: PaidSignaturesOf): Promise<PaidSignaturesUsed> => {
  const [row] = UsedRow.array().parse(
    await sql`
      WITH places AS (
        SELECT user_id, starts_with(key, 'paid-signature:' || user_id || ':exit:') = ${exits} AS asked
        FROM protocol.paid_signatures
        WHERE month = ${month}
      )
      SELECT
        count(*)::int AS "count",
        count(*) FILTER (WHERE asked)::int AS "all",
        count(*) FILTER (WHERE asked AND user_id = ${userId})::int AS "person",
        (
          SELECT coalesce(sum(least(n, ${sure}::int)), 0)::int
          FROM (SELECT count(*) AS n FROM places WHERE asked AND user_id <> ${userId} GROUP BY user_id) others
        ) AS "sureUsed"
      FROM places`,
  );
  if (!row) throw new Error('protocol.paid_signatures could not be counted');
  return row;
};

export class PostgresPaidSignatureStore implements PaidSignatureStore {
  constructor(private readonly sql: Sql) {}

  async take({ key, userId, month, at }: PaidSignatureInput, room: PaidSignatureRoom): Promise<PaidSignatureTake> {
    return this.sql.begin(async (tx): Promise<PaidSignatureTake> => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`protocol.paid_signatures:${month}`}))`;
      const now = await usedOf(tx, { userId, month, sure: sureOf(room), exits: key.startsWith(exitKeyStart(userId)) });
      const there = await tx`SELECT 1 FROM protocol.paid_signatures WHERE key = ${key} AND month = ${month}`;
      const said = taken(there.length > 0, now, room);
      if (said.counted)
        await tx`INSERT INTO protocol.paid_signatures (key, user_id, month, created_at) VALUES (${key}, ${userId}, ${month}, ${at.toISOString()})`;
      return said;
    });
  }

  async has(userId: string, [one, other]: readonly [string, string]) {
    const rows = await this.sql`
      SELECT 1 FROM protocol.paid_signatures
      WHERE user_id = ${userId} AND (starts_with(key, ${one}) OR starts_with(key, ${other}))
      LIMIT 1`;
    return rows.length > 0;
  }

  used(of: PaidSignaturesOf) {
    return usedOf(this.sql, of);
  }

  async count(month: string) {
    const [row] = CountRow.array().parse(await this.sql`SELECT count(*)::int AS n FROM protocol.paid_signatures WHERE month = ${month}`);
    return row?.n ?? 0;
  }
}
