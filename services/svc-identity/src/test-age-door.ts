import type { Sql } from 'postgres';
import type { TestAgeSubject } from '@intafaced/service-kit';
import { z } from 'zod';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const Aged = z.object({ created_at: z.coerce.date() }).array();

/**
 * One person's email confirmation requests (J-identity-01 #6 #7b), made `ms` earlier: the interval between two mails
 * passes as if it had been waited out. The id is the person's user id. Every time of theirs that the interval, the
 * hourly budget, a link's lifetime and the wrong-code count read moves back together (each request, each mailed proof's
 * made, end and used times, and the audit), so their order and the gaps between them stay as they were. Null when the
 * person has asked for none.
 */
export function ageEmailConfirmation(sql: Sql): TestAgeSubject {
  return async (id, ms) => {
    if (!UUID.test(id)) return null;
    const back = ms / 1000;
    const requests = await sql.begin(async (tx) => {
      const attempts = Aged.parse(
        await tx`
          UPDATE email_confirmation_attempts SET created_at = created_at - make_interval(secs => ${back})
          WHERE user_id = ${id} RETURNING created_at`,
      );
      if (attempts.length === 0) return attempts;
      await tx`
        UPDATE email_confirmation_proofs
        SET created_at = created_at - make_interval(secs => ${back}),
            expires_at = expires_at - make_interval(secs => ${back}),
            consumed_at = consumed_at - make_interval(secs => ${back})
        WHERE user_id = ${id}`;
      await tx`
        UPDATE email_confirmation_audit SET created_at = created_at - make_interval(secs => ${back})
        WHERE user_id = ${id}`;
      return attempts;
    });
    if (requests.length === 0) return null;
    const newest = Math.max(...requests.map((r) => r.created_at.getTime()));
    return { newestRequestAt: new Date(newest).toISOString(), requests: String(requests.length) };
  };
}
