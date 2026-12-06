import type { TestAgeSubject } from '@intafaced/service-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';

const AgedQuote = z.object({ taker_id: z.string(), created_at: z.date(), expires_at: z.date() });

/**
 * A take quote still held (id: the quote id), made `ms` earlier (J-p2p-01 #4): it ends as if its window had gone by,
 * so `trades.take` with it refuses `p2p.quote_expired`. Its made and end times move back together, so the window check
 * (`take_quotes_window_ck`) and the quote's length stay as they were. A quote already ended is not aged. A quote holds
 * no money and reserves nothing; no trade, escrow or ledger posting is touched.
 *
 * index.ts opens the door (`testAgeDoorOpen`) before anything else starts, so svc-p2p refuses to start with it anywhere
 * but a TEST stack, and mounts it always; closed, it answers `test_age.door_closed`.
 */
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
