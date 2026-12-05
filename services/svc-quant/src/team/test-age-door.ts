import type { TestAgeSubject } from '@intafaced/service-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';

const AgedLock = z.object({ holder_id: z.string(), taken_at: z.date(), expires_at: z.date() });

function relation(schema: string, table: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(schema)) throw new Error(`refusing sql identifier ${schema}.${table}`);
  return `"${schema}"."${table}"`;
}

/**
 * A strategy's live edit lock (id: the strategy id), made `ms` earlier (J-algo-dev-08 #3): it lapses as if its time had
 * gone by, so another person may take it. Its taken and expiry times move back together. A lock already lapsed is not
 * aged. Support grants are not a subject: they and their reads are insert-only (the audit trigger), so they keep their
 * real times.
 *
 * index.ts opens the door (`testAgeDoorOpen`) before any store, so it refuses to start with it anywhere but a TEST stack,
 * and mounts it always. It reads INTERNAL_SERVICE_SECRET only while the door is open, to check the stack's signed call;
 * closed, no call is verified. svc-quant still holds no ledger client and posts nothing.
 */
export function ageEditLock(sql: Sql, schema = 'quant'): TestAgeSubject {
  const locks = relation(schema, 'strategy_edit_locks');
  return async (id, ms) => {
    const back = ms / 1000;
    const rows = AgedLock.array().parse(
      await sql.unsafe(
        `UPDATE ${locks}
         SET taken_at = taken_at - make_interval(secs => $2), expires_at = expires_at - make_interval(secs => $2)
         WHERE strategy_id = $1 AND expires_at > now()
         RETURNING holder_id::text AS holder_id, taken_at, expires_at`,
        [id, back],
      ),
    );
    const row = rows[0];
    return row ? { holderId: row.holder_id, takenAt: row.taken_at.toISOString(), expiresAt: row.expires_at.toISOString() } : null;
  };
}
