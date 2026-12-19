import type { Sql } from 'postgres';
import type { PayloadOf } from '@intafaced/events';
import { z } from 'zod';
import { NOTIFY_RECON_ALERT_FEED_KINDS, type NotifyReconAlertFeedEntry } from '@intafaced/contracts/ops-reconciliation-alerts';

export type ReconAlertFeedEntry = NotifyReconAlertFeedEntry;

export type ReconAlertTransition = Omit<ReconAlertFeedEntry, 'receivedAt'>;

export interface ReconAlertFeedStore {
  record(entry: ReconAlertTransition, receivedAt: Date): Promise<{ inserted: boolean }>;
  list(alertId: string): Promise<ReconAlertFeedEntry[]>;
}

export function opened(p: PayloadOf<'coreOpsReconciliationAlertOpened'>, eventKey: string): ReconAlertTransition {
  return {
    eventKey,
    alertId: p.alertId,
    sequence: p.sequence,
    kind: 'opened',
    team: p.team,
    state: 'open',
    actor: 'auto',
    occurredAt: p.openedAt,
  };
}
export function updated(p: PayloadOf<'coreOpsReconciliationAlertUpdated'>, eventKey: string): ReconAlertTransition {
  return {
    eventKey,
    alertId: p.alertId,
    sequence: p.sequence,
    kind: p.transition,
    team: null,
    state: p.state,
    actor: p.actor,
    occurredAt: p.changedAt,
  };
}
export function resolved(p: PayloadOf<'coreOpsReconciliationAlertResolved'>, eventKey: string): ReconAlertTransition {
  return {
    eventKey,
    alertId: p.alertId,
    sequence: p.sequence,
    kind: 'resolved',
    team: null,
    state: 'resolved',
    actor: p.actor,
    occurredAt: p.resolvedAt,
  };
}
export function accepted(p: PayloadOf<'coreOpsReconciliationAlertAccepted'>, eventKey: string): ReconAlertTransition {
  return {
    eventKey,
    alertId: p.alertId,
    sequence: p.sequence,
    kind: 'accepted',
    team: null,
    state: 'accepted',
    actor: p.approvedBy,
    occurredAt: p.acceptedAt,
  };
}

export class MemoryReconAlertFeedStore implements ReconAlertFeedStore {
  private readonly rows = new Map<string, ReconAlertFeedEntry>();

  async record(entry: ReconAlertTransition, receivedAt: Date): Promise<{ inserted: boolean }> {
    if (this.rows.has(entry.eventKey)) return { inserted: false };
    if ([...this.rows.values()].some((r) => r.alertId === entry.alertId && r.sequence === entry.sequence)) return { inserted: false };
    this.rows.set(entry.eventKey, { ...entry, receivedAt: receivedAt.toISOString() });
    return { inserted: true };
  }

  async list(alertId: string): Promise<ReconAlertFeedEntry[]> {
    return [...this.rows.values()].filter((r) => r.alertId === alertId).sort((a, b) => a.sequence - b.sequence);
  }
}

const FeedRow = z.object({
  event_key: z.string(),
  alert_id: z.string(),
  sequence: z.number().int(),
  kind: z.enum(NOTIFY_RECON_ALERT_FEED_KINDS),
  team: z.enum(['finance', 'platform']).nullable(),
  state: z.enum(['open', 'acknowledged', 'snoozed', 'resolved', 'accepted']),
  actor: z.string(),
  occurred_at: z.date(),
  received_at: z.date(),
});

const inlineSchema1 = z.array(z.object({ event_key: z.string() }));

export class SqlReconAlertFeedStore implements ReconAlertFeedStore {
  constructor(private readonly sql: Sql) {}

  async record(entry: ReconAlertTransition, receivedAt: Date): Promise<{ inserted: boolean }> {
    const rows = inlineSchema1.parse(
      await this.sql`
      INSERT INTO notify.reconciliation_alert_feed (event_key, alert_id, sequence, kind, team, state, actor, occurred_at, received_at)
      VALUES (${entry.eventKey}, ${entry.alertId}, ${entry.sequence}, ${entry.kind}, ${entry.team}, ${entry.state}, ${entry.actor},
        ${entry.occurredAt}, ${receivedAt})
      ON CONFLICT DO NOTHING
      RETURNING event_key
    `,
    );
    return { inserted: rows.length > 0 };
  }

  async list(alertId: string): Promise<ReconAlertFeedEntry[]> {
    const rows = FeedRow.array().parse(
      await this.sql`
      SELECT event_key, alert_id::text AS alert_id, sequence, kind, team, state, actor, occurred_at, received_at
        FROM notify.reconciliation_alert_feed WHERE alert_id = ${alertId} ORDER BY sequence
    `,
    );
    return rows.map((r) => ({
      eventKey: r.event_key,
      alertId: r.alert_id,
      sequence: r.sequence,
      kind: r.kind,
      team: r.team,
      state: r.state,
      actor: r.actor,
      occurredAt: r.occurred_at.toISOString(),
      receivedAt: r.received_at.toISOString(),
    }));
  }
}
