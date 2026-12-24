import type { Sql, TransactionSql } from 'postgres';
import { EVENT_CATALOG, type EventBus, type PayloadOf, type Subscription } from '@intafaced/events';

export type AlertEventName =
  | 'coreOpsReconciliationAlertOpened'
  | 'coreOpsReconciliationAlertUpdated'
  | 'coreOpsReconciliationAlertResolved'
  | 'coreOpsReconciliationAlertAccepted';
export type AlertEventPayload<K extends AlertEventName> = PayloadOf<K>;

const alertEventKey = (alertId: string, sequence: number): string => `ops:reconciliation-alert:${alertId}:${sequence}`;
const ALERT_EVENT_EMPTY_CACHE_MS = 15_000;
const TX_SETTLE_GUARD_MS = 2_000;
let alertEventEpoch = 0;
let alertEventLastWriteAt = 0;
const emptyRelayBySql = new WeakMap<Sql, { until: number; epoch: number }>();

export async function queueAlertEvent<K extends AlertEventName>(
  tx: TransactionSql,
  name: K,
  payload: AlertEventPayload<K>,
  now: Date,
): Promise<void> {
  const parsed = EVENT_CATALOG[name].schema.parse(payload) as AlertEventPayload<K>;
  const { alertId, sequence } = parsed as { alertId: string; sequence: number };
  await tx`
    INSERT INTO ops.reconciliation_alert_events (alert_id, sequence, name, payload, idempotency_key, created_at)
    VALUES (${alertId}, ${sequence}, ${name}, ${tx.json(parsed as never)}, ${alertEventKey(alertId, sequence)}, ${now})
  `;
  alertEventEpoch += 1;
  alertEventLastWriteAt = Date.now();
}

async function publishAlertEvent(bus: EventBus, name: AlertEventName, payload: unknown, idempotencyKey: string): Promise<void> {
  switch (name) {
    case 'coreOpsReconciliationAlertOpened':
      await bus.publish('coreOpsReconciliationAlertOpened', payload as PayloadOf<'coreOpsReconciliationAlertOpened'>, { idempotencyKey });
      return;
    case 'coreOpsReconciliationAlertUpdated':
      await bus.publish('coreOpsReconciliationAlertUpdated', payload as PayloadOf<'coreOpsReconciliationAlertUpdated'>, { idempotencyKey });
      return;
    case 'coreOpsReconciliationAlertResolved':
      await bus.publish('coreOpsReconciliationAlertResolved', payload as PayloadOf<'coreOpsReconciliationAlertResolved'>, {
        idempotencyKey,
      });
      return;
    case 'coreOpsReconciliationAlertAccepted':
      await bus.publish('coreOpsReconciliationAlertAccepted', payload as PayloadOf<'coreOpsReconciliationAlertAccepted'>, {
        idempotencyKey,
      });
      return;
  }
}

export async function relayAlertEvents(deps: { sql: Sql; bus: EventBus; now: () => Date }, limit = 50): Promise<number> {
  const cached = emptyRelayBySql.get(deps.sql);
  if (cached && cached.epoch === alertEventEpoch && Date.now() < cached.until) return 0;
  const startEpoch = alertEventEpoch;
  const due = await deps.sql<{ id: string }[]>`
    SELECT e.id::text AS id FROM ops.reconciliation_alert_events e WHERE e.published_at IS NULL ORDER BY e.id LIMIT ${limit}
  `;
  if (due.length === 0) {
    const doneMs = Date.now();
    if (startEpoch === alertEventEpoch && doneMs - alertEventLastWriteAt >= TX_SETTLE_GUARD_MS) {
      emptyRelayBySql.set(deps.sql, { until: doneMs + ALERT_EVENT_EMPTY_CACHE_MS, epoch: startEpoch });
    }
    return 0;
  }
  emptyRelayBySql.delete(deps.sql);
  let published = 0;
  for (const { id } of due) {
    const sent = await deps.sql.begin(async (tx) => {
      const [row] = await tx<{ name: AlertEventName; payload: unknown; idempotency_key: string }[]>`
        SELECT name, payload, idempotency_key FROM ops.reconciliation_alert_events
         WHERE id = ${id} AND published_at IS NULL FOR UPDATE SKIP LOCKED
      `;
      if (!row) return false;
      await publishAlertEvent(deps.bus, row.name, row.payload, row.idempotency_key);
      await tx`UPDATE ops.reconciliation_alert_events SET published_at = ${deps.now()} WHERE id = ${id}`;
      return true;
    });
    if (sent) published += 1;
  }
  return published;
}

export async function subscribeRunFailed(deps: { sql: Sql; bus: EventBus; now: () => Date }): Promise<Subscription> {
  return deps.bus.subscribe(
    'ledgerReconciliationRunFailed',
    async (payload, envelope) => {
      await deps.sql`
        INSERT INTO ops.reconciliation_platform_incidents (event_key, error_code, phase, consecutive_incomplete, ledger_run_id,
          occurred_at, received_at)
        VALUES (${envelope.idempotencyKey}, ${payload.errorCode}, ${payload.phase}, ${payload.consecutiveIncomplete},
          ${payload.runId}, ${envelope.occurredAt}, ${deps.now()})
        ON CONFLICT (event_key) DO NOTHING
      `;
    },
    { durable: 'ops-recon-run-failed' },
  );
}
