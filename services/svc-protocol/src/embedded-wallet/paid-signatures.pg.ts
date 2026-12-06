import type { Sql } from 'postgres';
import { z } from 'zod';
import { perPersonPaidSignatureCeiling, type PaidSignatureStore } from './paid-signatures.js';

/**
 * Postgres `PaidSignatureStore` over `protocol.paid_signatures` (20261129130000). The business key is the primary key,
 * and each take holds the month's advisory lock, so two prepares at once never both take the month's or person's last
 * place.
 */
const CountRow = z.object({ n: z.number().int() });
const TakeCountsRow = z.object({ n: z.number().int(), person_n: z.number().int() });
const KeyRow = z.object({ key: z.string() });

export class PostgresPaidSignatureStore implements PaidSignatureStore {
  constructor(private readonly sql: Sql) {}

  async take(
    input: { key: string; userId: string; month: string; at: Date },
    ceiling: number,
    perPersonCeiling: number = perPersonPaidSignatureCeiling(ceiling),
  ) {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`protocol.paid_signatures:${input.month}`}))`;
      const [counted] = TakeCountsRow.array().parse(
        await tx`
          SELECT
            count(*)::int AS n,
            count(*) FILTER (WHERE user_id = ${input.userId})::int AS person_n
          FROM protocol.paid_signatures
          WHERE month = ${input.month}`,
      );
      const count = counted?.n ?? 0;
      const personCount = counted?.person_n ?? 0;
      const [already] = KeyRow.array().parse(
        await tx`SELECT key FROM protocol.paid_signatures WHERE key = ${input.key} AND month = ${input.month}`,
      );
      if (already) return { counted: false, refused: false, count };
      if (count >= ceiling) return { counted: false, refused: true, refusedBy: 'ceiling' as const, count };
      if (personCount >= perPersonCeiling) return { counted: false, refused: true, refusedBy: 'person' as const, count };
      await tx`
        INSERT INTO protocol.paid_signatures (key, user_id, month, created_at)
        VALUES (${input.key}, ${input.userId}, ${input.month}, ${input.at.toISOString()})
        ON CONFLICT (key, month) DO NOTHING`;
      return { counted: true, refused: false, count: count + 1 };
    });
  }

  async count(month: string) {
    const [row] = CountRow.array().parse(await this.sql`SELECT count(*)::int AS n FROM protocol.paid_signatures WHERE month = ${month}`);
    return row?.n ?? 0;
  }
}
