import type { Sql } from 'postgres';
import type { EventBus } from '@intafaced/events';

export interface SelfFreezeRelayDeps {
  readonly sql: Sql;
  readonly bus: Pick<EventBus, 'publish'>;
  readonly now: () => Date;
}

const EMPTY_RELAY_CACHE_MS = 10_000;
const TX_SETTLE_GUARD_MS = 2_000;
let dirtyEpoch = 0;
let lastWriteAt = 0;
const emptyRelayBySql = new WeakMap<Sql, { until: number; epoch: number }>();

export function markSelfFreezeEventsDirty(): void {
  dirtyEpoch += 1;
  lastWriteAt = Date.now();
}

export async function relaySelfFreezeEvents(deps: SelfFreezeRelayDeps, limit = 50): Promise<number> {
  const cached = emptyRelayBySql.get(deps.sql);
  if (cached && cached.epoch === dirtyEpoch && Date.now() < cached.until) return 0;
  const startEpoch = dirtyEpoch;
  const due = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM account_self_freezes WHERE published_at IS NULL ORDER BY since, id LIMIT ${limit}`;
  if (due.length === 0) {
    const doneMs = Date.now();
    if (startEpoch === dirtyEpoch && doneMs - lastWriteAt >= TX_SETTLE_GUARD_MS) {
      emptyRelayBySql.set(deps.sql, { until: doneMs + EMPTY_RELAY_CACHE_MS, epoch: startEpoch });
    }
    return 0;
  }
  emptyRelayBySql.delete(deps.sql);
  let published = 0;
  let failure: unknown;
  for (const { id } of due) {
    try {
      published += await relayOne(deps, id);
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure !== undefined) throw failure;
  return published;
}

async function relayOne(deps: SelfFreezeRelayDeps, id: string): Promise<number> {
  return deps.sql.begin(async (tx) => {
    const [row] = await tx<Array<{ user_id: string; since: Date; published_at: Date | null }>>`
      SELECT user_id, since, published_at FROM account_self_freezes WHERE id = ${id} FOR UPDATE SKIP LOCKED`;
    if (!row || row.published_at) return 0;
    await deps.bus.publish(
      'selfFreezeApplied',
      { userId: row.user_id, freezeId: id, since: new Date(row.since).toISOString() },
      { idempotencyKey: `identity.self_freeze.frozen:${id}` },
    );
    await tx`UPDATE account_self_freezes SET published_at = ${deps.now()} WHERE id = ${id}`;
    return 1;
  });
}
