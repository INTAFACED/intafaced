import type { TestAgeSubject } from '@intafaced/service-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';

const AgedQuote = z.object({ taker_id: z.string(), created_at: z.date(), expires_at: z.date() });

export function ageTakeQuote(sql: Sql): TestAgeSubject {
  return async (id, ms) => {
    if (!z.uuid().safeParse(id).success) return null;
    const back = ms / 1000;
    const rows = AgedQuote.array().parse(
      await sql`
        UPDATE p2p.take_quotes
           SET created_at = created_at - make_interval(secs => ${back}), expires_at = expires_at - make_interval(secs => ${back})
         WHERE quote_id = ${id} AND expires_at > now()
         RETURNING taker_id, created_at, expires_at`,
    );
    const row = rows[0];
    return row ? { takerId: row.taker_id, createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString() } : null;
  };
}
