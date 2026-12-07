import type { Sql } from 'postgres';
import { z } from 'zod';
import type { RelaySendStore, RelaySendTake } from './relay-cap.js';

/**
 * Postgres `RelaySendStore` over `protocol.pq_relay_sends` (20261206120000). The business key is the primary key, and each
 * take holds the day's advisory lock, so two sends at once never both take the day's or one person's last place.
 */
const TakeCountsRow = z.object({ n: z.number().int(), person_n: z.number().int(), already: z.boolean() });

export class PostgresRelaySendStore implements RelaySendStore {
  constructor(private readonly sql: Sql) {}

  async take(input: { key: string; userId: string; day: string; at: Date }, cap: number, perPerson: number): Promise<RelaySendTake> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`protocol.pq_relay_sends:${input.day}`}))`;
      const [counted] = TakeCountsRow.array().parse(
        await tx`
          SELECT
            count(*)::int AS n,
            count(*) FILTER (WHERE user_id = ${input.userId})::int AS person_n,
            bool_or(key = ${input.key}) IS TRUE AS already
          FROM protocol.pq_relay_sends
          WHERE day = ${input.day}`,
      );
      const count = counted?.n ?? 0;
      if (counted?.already) return { count };
      if (count >= cap) return { refusedBy: 'cap' as const, count };
      if ((counted?.person_n ?? 0) >= perPerson) return { refusedBy: 'person' as const, count };
      await tx`
        INSERT INTO protocol.pq_relay_sends (key, user_id, day, created_at)
        VALUES (${input.key}, ${input.userId}, ${input.day}, ${input.at.toISOString()})
        ON CONFLICT (key, day) DO NOTHING`;
      return { count: count + 1 };
    });
  }
}
