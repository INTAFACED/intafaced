import type { Sql } from 'postgres';
import type { AlertCondition, AlertPriceSource, PriceAlert } from './types.js';

export const NOTIFY_ALERT_TRIGGER_LOG_RETENTION_UNSET = 'notify.alert_trigger_log_retention_unset' as const;

export type AlertTrigger = {
  readonly alertId: string;
  readonly seq: number;
  readonly userId: string;
  readonly marketId: string;
  readonly condition: AlertCondition;
  readonly targetPrice: string;
  readonly markPrice: string;
  readonly source: AlertPriceSource | null;
  readonly firedAt: Date;
  readonly notificationId: string | null;
};

export interface AlertTriggerLog {
  record(trigger: AlertTrigger): Promise<void>;
  list(userId: string, opts: { alertId?: string; since: Date; limit: number }): Promise<readonly AlertTrigger[]>;
  prune(before: Date): Promise<number>;
}

export const triggerOf = (alert: PriceAlert, markPrice: string, firedAt: Date, notificationId: string | null, seq = 1): AlertTrigger => ({
  alertId: alert.id,
  seq,
  userId: alert.userId,
  marketId: alert.marketId,
  condition: alert.condition,
  targetPrice: alert.targetPrice,
  markPrice,
  source: alert.kind === 'price' ? alert.source : null,
  firedAt,
  notificationId,
});

export class MemoryAlertTriggerLog implements AlertTriggerLog {
  private readonly rows = new Map<string, AlertTrigger>();

  async record(trigger: AlertTrigger): Promise<void> {
    const key = `${trigger.alertId}:${trigger.seq}`;
    if (!this.rows.has(key)) this.rows.set(key, trigger);
  }

  async list(userId: string, opts: { alertId?: string; since: Date; limit: number }): Promise<readonly AlertTrigger[]> {
    return [...this.rows.values()]
      .filter((r) => r.userId === userId && (opts.alertId === undefined || r.alertId === opts.alertId) && r.firedAt >= opts.since)
      .sort((a, b) => b.firedAt.getTime() - a.firedAt.getTime())
      .slice(0, opts.limit);
  }

  async prune(before: Date): Promise<number> {
    let dropped = 0;
    for (const [key, row] of this.rows) {
      if (row.firedAt < before) {
        this.rows.delete(key);
        dropped += 1;
      }
    }
    return dropped;
  }
}

type TriggerRow = {
  alert_id: string;
  seq: number;
  user_id: string;
  market_id: string;
  condition: AlertCondition;
  target_price: string;
  mark_price: string;
  source: AlertPriceSource | null;
  fired_at: Date;
  notification_id: string | null;
};

const mapTrigger = (r: TriggerRow): AlertTrigger => ({
  alertId: r.alert_id,
  seq: r.seq,
  userId: r.user_id,
  marketId: r.market_id,
  condition: r.condition,
  targetPrice: r.target_price,
  markPrice: r.mark_price,
  source: r.source,
  firedAt: r.fired_at,
  notificationId: r.notification_id,
});

export class PostgresAlertTriggerLog implements AlertTriggerLog {
  constructor(private readonly sql: Sql) {}

  async record(t: AlertTrigger): Promise<void> {
    await this.sql`
      INSERT INTO notify.alert_fires (alert_id, seq, user_id, market_id, condition, target_price, mark_price, source, fired_at, notification_id)
      VALUES (${t.alertId}, ${t.seq}, ${t.userId}, ${t.marketId}, ${t.condition}, ${t.targetPrice}, ${t.markPrice}, ${t.source}, ${t.firedAt}, ${t.notificationId})
      ON CONFLICT (alert_id, seq) DO NOTHING
    `;
  }

  async list(userId: string, opts: { alertId?: string; since: Date; limit: number }): Promise<readonly AlertTrigger[]> {
    const rows = await this.sql<TriggerRow[]>`
      SELECT alert_id, seq, user_id, market_id, condition, target_price, mark_price, source, fired_at, notification_id
      FROM notify.alert_fires
      WHERE user_id = ${userId} AND fired_at >= ${opts.since}
        ${opts.alertId === undefined ? this.sql`` : this.sql`AND alert_id = ${opts.alertId}`}
      ORDER BY fired_at DESC
      LIMIT ${opts.limit}
    `;
    return rows.map(mapTrigger);
  }

  async prune(before: Date): Promise<number> {
    const rows = await this.sql<{ alert_id: string }[]>`DELETE FROM notify.alert_fires WHERE fired_at < ${before} RETURNING alert_id`;
    return rows.length;
  }
}
