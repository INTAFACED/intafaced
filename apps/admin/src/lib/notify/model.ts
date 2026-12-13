import type { Part } from '@/lib/part';
import { isRecord } from '@intafaced/contracts/guards';

export const DELIVERIES_PAGE = 200;
const STATUSES = ['pending', 'accepted', 'refused', 'failed', 'abandoned'] as const;
type DeliveryStatus = (typeof STATUSES)[number];
const FAILURE_STATUSES: readonly DeliveryStatus[] = ['refused', 'failed', 'abandoned'];

export interface DeliveryRow {
  readonly id: string;
  readonly notificationId: string;
  readonly channel: string;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly attemptedAt: string | null;
  readonly acceptedAt: string | null;
  readonly refusalCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeliveriesRead {
  readonly rows: readonly DeliveryRow[];
  readonly limit: number;
}

export interface NotifyHealth {
  readonly ok: boolean;
  readonly fanoutEnabled: boolean;
}

export interface NotifyView {
  readonly asOf: string;
  readonly deliveries: Part<DeliveriesRead>;
  readonly health: Part<NotifyHealth>;
}

const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

export function readDeliveries(raw: unknown, limit: number): DeliveriesRead | null {
  if (!Array.isArray(raw)) return null;
  const rows: DeliveryRow[] = [];
  for (const row of raw) {
    if (!isRecord(row)) return null;
    const { id, notificationId, channel, status, attempts, attemptedAt, acceptedAt, refusalCode, createdAt, updatedAt } = row;
    if (typeof id !== 'string' || typeof notificationId !== 'string' || typeof channel !== 'string' || channel === '') return null;
    if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status)) return null;
    if (typeof attempts !== 'number' || !Number.isInteger(attempts) || attempts < 0) return null;
    if (!(attemptedAt === null || isIso(attemptedAt)) || !(acceptedAt === null || isIso(acceptedAt))) return null;
    if (!(refusalCode === null || typeof refusalCode === 'string')) return null;
    if (!isIso(createdAt) || !isIso(updatedAt)) return null;
    rows.push({
      id,
      notificationId,
      channel,
      status: status as DeliveryStatus,
      attempts,
      attemptedAt,
      acceptedAt,
      refusalCode,
      createdAt,
      updatedAt,
    });
  }
  return { rows, limit };
}

export function readHealth(raw: unknown): NotifyHealth | null {
  if (!isRecord(raw) || typeof raw.ok !== 'boolean' || typeof raw.fanoutEnabled !== 'boolean' || raw.service !== 'svc-notify') return null;
  return { ok: raw.ok, fanoutEnabled: raw.fanoutEnabled };
}

export interface ChannelStats {
  readonly channel: string;
  readonly total: number;
  readonly counts: Readonly<Record<DeliveryStatus, number>>;
  readonly settled: number;
  readonly acceptedPercent: number | null;
  readonly oldestPendingCreatedAt: string | null;
  readonly topRefusalCodes: readonly { readonly code: string; readonly count: number }[];
}

const zero = (): Record<DeliveryStatus, number> => ({ pending: 0, accepted: 0, refused: 0, failed: 0, abandoned: 0 });

export function channelStats(rows: readonly DeliveryRow[]): ChannelStats[] {
  const by = new Map<string, DeliveryRow[]>();
  for (const row of rows) by.set(row.channel, [...(by.get(row.channel) ?? []), row]);
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([channel, list]) => {
      const counts = zero();
      const codes = new Map<string, number>();
      let oldestPending: string | null = null;
      for (const r of list) {
        counts[r.status] += 1;
        if (r.status === 'pending' && (oldestPending === null || Date.parse(r.createdAt) < Date.parse(oldestPending)))
          oldestPending = r.createdAt;
        if (FAILURE_STATUSES.includes(r.status) && r.refusalCode) codes.set(r.refusalCode, (codes.get(r.refusalCode) ?? 0) + 1);
      }
      const settled = list.length - counts.pending;
      return {
        channel,
        total: list.length,
        counts,
        settled,
        acceptedPercent: settled === 0 ? null : Math.floor((counts.accepted * 100) / settled),
        oldestPendingCreatedAt: oldestPending,
        topRefusalCodes: [...codes.entries()]
          .map(([code, count]) => ({ code, count }))
          .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
          .slice(0, 3),
      };
    });
}

export function failureRows(rows: readonly DeliveryRow[]): DeliveryRow[] {
  return rows
    .filter((r) => FAILURE_STATUSES.includes(r.status))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
}

export interface Span {
  readonly from: string;
  readonly to: string;
  readonly pageFull: boolean;
}

export function spanOf(read: DeliveriesRead): Span | null {
  if (read.rows.length === 0) return null;
  const times = read.rows.map((r) => Date.parse(r.updatedAt));
  return {
    from: new Date(Math.min(...times)).toISOString(),
    to: new Date(Math.max(...times)).toISOString(),
    pageFull: read.rows.length >= read.limit,
  };
}
