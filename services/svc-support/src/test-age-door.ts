import type { Sql } from 'postgres';
import type { TestAgeSubject } from '@intafaced/service-kit';
import { z } from 'zod';

const AgedRow = z.object({ status: z.string(), token_expires_at: z.date(), erase_after: z.date() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function ageGuestLink(sql: Sql): TestAgeSubject {
  return async (id, ms) => {
    if (!UUID.test(id)) return null;
    const back = ms / 1000;
    const rows = AgedRow.array().parse(
      await sql`
      UPDATE support.guest_requests
      SET created_at = created_at - make_interval(secs => ${back}),
          updated_at = updated_at - make_interval(secs => ${back}),
          token_expires_at = token_expires_at - make_interval(secs => ${back}),
          erase_after = erase_after - make_interval(secs => ${back})
      WHERE id = ${id} AND status <> 'verified' AND erased_at IS NULL AND token_expires_at IS NOT NULL
      RETURNING status, token_expires_at, erase_after`,
    );
    const row = rows[0];
    return row
      ? { status: row.status, linkExpiresAt: row.token_expires_at.toISOString(), eraseAfter: row.erase_after.toISOString() }
      : null;
  };
}
