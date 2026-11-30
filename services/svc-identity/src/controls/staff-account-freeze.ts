/**
 * STAFF ACCOUNT FREEZE (J-ops-console-04 #1, OPS-accounts-desk-02): a founder's identity freeze on the console's Account
 * controls (`founder-controls.ts`, `change` with action `restrict`) writes one `staff_account_freezes` row in its own
 * transaction, keyed by the control's audit id. The relay below announces each row on the bus (`staffAccountFrozen`),
 * so every service that keeps a permission for an agent to act for the customer revokes it and stops their scheduled
 * agent orders. A freeze that rolls back leaves no row, so nothing is announced for it.
 *
 * It only takes power away: no balance, no ledger entry, and the customer's own wallet and venue funds are not touched.
 */
import { z } from 'zod';
import type { Sql } from 'postgres';
import type { Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';

const IdRow = z.object({ id: z.string() });
const DueRow = z.object({ user_id: z.string(), recorded_at: z.date(), published_at: z.date().nullable() });

/** The freeze's own row, keyed by the control's audit id, inside the freeze's transaction. */
export async function recordStaffAccountFreeze(
  tx: Queryable,
  freeze: { readonly auditId: string; readonly userId: string },
): Promise<void> {
  await tx`INSERT INTO staff_account_freezes (id, user_id) VALUES (${freeze.auditId}, ${freeze.userId})`;
}

/**
 * The relay: announces each staff account freeze whose `published_at` is null on the bus (`staffAccountFrozen`), at
 * least once, with the business key `identity.staff_account_freeze.frozen:<id>`. A row another run holds is skipped; a
 * publish that fails leaves the row for the next run. Moves no money.
 */
export async function relayStaffAccountFreezeEvents(
  deps: { readonly sql: Sql; readonly bus: Pick<EventBus, 'publish'>; readonly now: () => Date },
  limit = 50,
): Promise<number> {
  const due = IdRow.array().parse(
    await deps.sql`SELECT id FROM staff_account_freezes WHERE published_at IS NULL ORDER BY recorded_at, id LIMIT ${limit}`,
  );
  let published = 0;
  let failure: unknown;
  for (const { id } of due) {
    try {
      published += await deps.sql.begin(async (tx) => {
        const [row] = DueRow.array().parse(
          await tx`SELECT user_id, recorded_at, published_at FROM staff_account_freezes WHERE id = ${id} FOR UPDATE SKIP LOCKED`,
        );
        if (!row || row.published_at) return 0;
        await deps.bus.publish(
          'staffAccountFrozen',
          { userId: row.user_id, freezeId: id, since: row.recorded_at.toISOString() },
          { idempotencyKey: `identity.staff_account_freeze.frozen:${id}` },
        );
        await tx`UPDATE staff_account_freezes SET published_at = ${deps.now()} WHERE id = ${id}`;
        return 1;
      });
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure !== undefined) throw failure;
  return published;
}
