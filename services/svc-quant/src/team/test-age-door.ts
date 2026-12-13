import type { TestAgeSubject } from '@intafaced/service-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';

const AgedLock = z.object({ holder_id: z.string(), taken_at: z.date(), expires_at: z.date() });

function relation(schema: string, table: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(schema)) throw new Error(`refusing sql identifier ${schema}.${table}`);
  return `"${schema}"."${table}"`;
}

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
