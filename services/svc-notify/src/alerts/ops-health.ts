import type { Sql } from 'postgres';
import type { AlertSweepReport } from './service.js';

export interface AlertSweepRecord {
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly report: AlertSweepReport;
}

export interface AlertSweepFailure {
  readonly at: Date;
  readonly message: string;
}

const DELIVERY_STATUSES = ['pending', 'accepted', 'refused', 'failed', 'abandoned'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface ChannelDeliveries {
  readonly channel: string;
  readonly total: number;
  readonly byStatus: Readonly<Record<DeliveryStatus, number>>;
  readonly failures: number;
}

export interface AlertEngineHealth {
  readonly asOf: string;
  readonly since: string;
  readonly sweep: {
    readonly intervalMs: number;
    readonly lastStartedAt: string | null;
    readonly lastFinishedAt: string | null;
    readonly lastDurationMs: number | null;
    readonly lagSeconds: number | null;
    readonly late: boolean | null;
    readonly last: AlertSweepReport | null;
    readonly lastFailure: { readonly at: string; readonly message: string } | null;
  };
  readonly firings: { readonly total: number; readonly byKind: Readonly<Record<string, number>> };
  readonly deliveries: readonly ChannelDeliveries[];
  readonly alerts: { readonly open: number; readonly firedToday: number; readonly byKindOpen: Readonly<Record<string, number>> };
}

const startOfUtcDay = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

function emptyStatuses(): Record<DeliveryStatus, number> {
  return { pending: 0, accepted: 0, refused: 0, failed: 0, abandoned: 0 };
}

export function channelDeliveries(rows: readonly { channel: string; status: string; n: number }[]): ChannelDeliveries[] {
  const by = new Map<string, Record<DeliveryStatus, number>>();
  for (const row of rows) {
    const statuses = by.get(row.channel) ?? emptyStatuses();
    if ((DELIVERY_STATUSES as readonly string[]).includes(row.status)) statuses[row.status as DeliveryStatus] += row.n;
    by.set(row.channel, statuses);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([channel, byStatus]) => ({
      channel,
      byStatus,
      total: DELIVERY_STATUSES.reduce((sum, s) => sum + byStatus[s], 0),
      failures: byStatus.failed + byStatus.abandoned,
    }));
}

export function webhookStatus(status: string, attempts: number): DeliveryStatus | null {
  if (status === 'delivered') return 'accepted';
  if (status === 'failed') return 'abandoned';
  if (status === 'pending') return attempts > 0 ? 'failed' : 'pending';
  return null;
}

export function sweepView(
  record: AlertSweepRecord | null,
  failure: AlertSweepFailure | null,
  intervalMs: number,
  now: Date,
): AlertEngineHealth['sweep'] {
  const lagSeconds = record ? Math.max(0, Math.floor((now.getTime() - record.finishedAt.getTime()) / 1000)) : null;
  const lastFailure =
    failure && (!record || failure.at > record.finishedAt) ? { at: failure.at.toISOString(), message: failure.message } : null;
  return {
    intervalMs,
    lastStartedAt: record?.startedAt.toISOString() ?? null,
    lastFinishedAt: record?.finishedAt.toISOString() ?? null,
    lastDurationMs: record ? record.finishedAt.getTime() - record.startedAt.getTime() : null,
    lagSeconds,
    late: lagSeconds === null ? null : lagSeconds * 1000 > intervalMs * 1.5,
    last: record?.report ?? null,
    lastFailure,
  };
}

export class AlertOpsReader {
  constructor(private readonly sql: Sql) {}

  async health(
    sweep: { record: AlertSweepRecord | null; failure: AlertSweepFailure | null; intervalMs: number },
    now: Date = new Date(),
  ): Promise<AlertEngineHealth> {
    const since = startOfUtcDay(now);
    const fires = await this.sql<{ kind: string; n: number }[]>`
      SELECT coalesce(a.kind, 'price') AS kind, count(*)::int AS n
        FROM notify.alert_fires f
        LEFT JOIN notify.price_alerts a ON a.id = f.alert_id
       WHERE f.fired_at >= ${since}
       GROUP BY 1`;
    const deliveries = await this.sql<{ channel: string; status: string; n: number }[]>`
      SELECT d.channel, d.status, count(*)::int AS n
        FROM notify.deliveries d
        JOIN notify.notifications n ON n.id = d.notification_id
       WHERE n.kind LIKE 'alert.%' AND n.created_at >= ${since}
       GROUP BY 1, 2`;
    const hooks = await this.sql<{ status: string; tried: boolean; n: number }[]>`
      SELECT status, jsonb_array_length(attempts) > 0 AS tried, count(*)::int AS n
        FROM notify.alert_webhook_deliveries
       WHERE created_at >= ${since}
       GROUP BY 1, 2`;
    const webhook = hooks.flatMap((r) => {
      const status = webhookStatus(r.status, r.tried ? 1 : 0);
      return status ? [{ channel: 'webhook', status, n: r.n }] : [];
    });
    const open = await this.sql<{ kind: string; n: number }[]>`
      SELECT kind, count(*)::int AS n FROM notify.price_alerts WHERE status IN ('active', 'stopped') GROUP BY 1`;
    const byKind = Object.fromEntries(fires.map((r) => [r.kind, r.n]));
    const firedToday = fires.reduce((sum, r) => sum + r.n, 0);
    const byKindOpen = Object.fromEntries(open.map((r) => [r.kind, r.n]));
    return {
      asOf: now.toISOString(),
      since: since.toISOString(),
      sweep: sweepView(sweep.record, sweep.failure, sweep.intervalMs, now),
      firings: { total: firedToday, byKind },
      deliveries: channelDeliveries([...deliveries, ...webhook]),
      alerts: { open: open.reduce((sum, r) => sum + r.n, 0), firedToday, byKindOpen },
    };
  }
}
