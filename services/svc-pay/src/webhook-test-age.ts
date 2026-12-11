import type { TestAgeSubject } from '@intafaced/service-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';

const AgedDelivery = z.object({ status: z.string(), next_attempt_at: z.date(), created_at: z.date() });

/**
 * A merchant webhook delivery still waiting to be sent or tried again (id: the delivery id), made `ms` earlier
 * (J-developer-10 #8): its claim lease or retry wait runs down as if its time had gone by, so a journey sees the drain
 * pass at that point without waiting it out. The row's next attempt and made times, and every attempt it journalled,
 * move back together, so their order and gaps stay as they were. A delivered or dead row is not aged. No payment,
 * ledger posting or endpoint is touched, and nothing is sent: the next drain pass decides that, as it always does.
 *
 * index.ts opens the door (`testAgeDoorOpen`) before any store, so svc-pay refuses to start with it anywhere but a TEST
 * stack, and mounts it always; closed, it answers `test_age.door_closed`.
 */
export function ageWebhookDelivery(sql: Sql): TestAgeSubject {
  return async (id, ms) => {
    if (!z.uuid().safeParse(id).success) return null;
    const back = ms / 1000;
    return sql.begin(async (tx) => {
      const rows = AgedDelivery.array().parse(
        await tx`
          UPDATE pay.merchant_webhook_deliveries
             SET next_attempt_at = next_attempt_at - make_interval(secs => ${back}),
                 created_at = created_at - make_interval(secs => ${back})
           WHERE id = ${id} AND status IN ('pending', 'failed', 'unknown')
           RETURNING status, next_attempt_at, created_at`,
      );
      const row = rows[0];
      if (!row) return null;
      await tx`
        UPDATE pay.merchant_webhook_attempts
           SET started_at = started_at - make_interval(secs => ${back}),
               finished_at = finished_at - make_interval(secs => ${back})
         WHERE delivery_id = ${id}`;
      return { status: row.status, nextAttemptAt: row.next_attempt_at.toISOString(), createdAt: row.created_at.toISOString() };
    });
  };
}
