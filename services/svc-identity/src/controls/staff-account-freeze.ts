import { z } from 'zod';
import type { Sql } from 'postgres';
import type { Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';

const IdRow = z.object({ id: z.string() });
const DueRow = z.object({ user_id: z.string(), recorded_at: z.date(), published_at: z.date().nullable() });

const STAFF_FREEZE_EMPTY_CACHE_MS = 10_000;
const TX_SETTLE_GUARD_MS = 2_000;
let staffFreezeDirtyEpoch = 0;
let staffFreezeLastWriteAt = 0;
const staffFreezeEmptyBySql = new WeakMap<Sql, { until: number; epoch: number }>();

export async function recordStaffAccountFreeze(
  tx: Queryable,
  freeze: { readonly auditId: string; readonly userId: string },
): Promise<void> {
  await tx`INSERT INTO staff_account_freezes (id, user_id) VALUES (${freeze.auditId}, ${freeze.userId})`;
  staffFreezeDirtyEpoch += 1;
  staffFreezeLastWriteAt = Date.now();
}

export async function relayStaffAccountFreezeEvents(
  deps: { readonly sql: Sql; readonly bus: Pick<EventBus, 'publish'>; readonly now: () => Date },
  limit = 50,
): Promise<number> {
  const cached = staffFreezeEmptyBySql.get(deps.sql);
  if (cached && cached.epoch === staffFreezeDirtyEpoch && Date.now() < cached.until) return 0;
  const startEpoch = staffFreezeDirtyEpoch;
  const due = IdRow.array().parse(
    await deps.sql`SELECT id FROM staff_account_freezes WHERE published_at IS NULL ORDER BY recorded_at, id LIMIT ${limit}`,
  );
  if (due.length === 0) {
    const doneMs = Date.now();
    if (startEpoch === staffFreezeDirtyEpoch && doneMs - staffFreezeLastWriteAt >= TX_SETTLE_GUARD_MS) {
      staffFreezeEmptyBySql.set(deps.sql, { until: doneMs + STAFF_FREEZE_EMPTY_CACHE_MS, epoch: startEpoch });
    }
    return 0;
  }
  staffFreezeEmptyBySql.delete(deps.sql);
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
