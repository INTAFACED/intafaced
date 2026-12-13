import type { ExportJob, ExportKind } from './schemas';
import { exportKinds } from './schemas';
import { portalCopy } from '../../copy';
import { utcDay } from '../../../../../shared/time';

const kindColumns: Record<ExportKind, readonly string[]> = {
  payments: [
    'payment_id',
    'created_at',
    'status',
    'asset',
    'amount',
    'captured_amount',
    'refunded_amount',
    'method',
    'rail',
    'rail_reference',
    'customer_reference',
  ],
  settlements: ['settlement_id', 'window', 'asset', 'gross', 'fees', 'net', 'status', 'payout_method', 'payout_reference', 'created_at'],
  payouts: ['settlement_id', 'window', 'asset', 'net_paid', 'status', 'payout_method', 'payout_reference', 'created_at'],
  refunds: ['event_id', 'payment_id', 'occurred_at', 'amount', 'asset'],
  ledger_statement: ['account', 'asset', 'kind', 'available'],
  disputes: ['dispute_id', 'payment_id', 'status', 'amount', 'asset', 'opened_at', 'reason_code'],
  fees: ['subject_kind', 'subject_id', 'asset', 'fee', 'recorded_at', 'fee_bps', 'applied_layer'],
};

const pricingLevelColumns = new Set(['fee_bps', 'applied_layer']);
export function columnsFor(kind: ExportKind, role: string | null): readonly string[] {
  const all = kindColumns[kind];
  return kind === 'fees' && (role === 'viewer' || role === 'developer') ? all.filter((c) => !pricingLevelColumns.has(c)) : all;
}

const paymentStatuses = ['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed'] as const;
const settlementStatuses = ['pending', 'posted', 'paid_out', 'failed'] as const;
const disputeStatuses = ['open', 'contested', 'accepted', 'won', 'lost'] as const;
export function statusesFor(kind: ExportKind): readonly string[] | null {
  return kind === 'payments'
    ? paymentStatuses
    : kind === 'settlements' || kind === 'payouts'
      ? settlementStatuses
      : kind === 'disputes'
        ? disputeStatuses
        : null;
}
export const hasDateRange = (kind: ExportKind) => kind !== 'ledger_statement';

export const isKnownKind = (kind: string): kind is ExportKind => (exportKinds as readonly string[]).includes(kind);

const overrides: Record<string, string> = {
  fee_bps: 'Fee rate',
  applied_layer: 'Pricing level',
  rail: 'Payment route',
  window: 'Settlement window',
  net_paid: 'Net paid',
  reason_code: 'Reason',
};
export function columnLabel(key: string): string {
  if (overrides[key]) return overrides[key]!;
  const words = key.split('_').map((w) => (w === 'id' ? 'ID' : w));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatBytes(raw: string | null | undefined): string {
  if (raw == null || !/^\d+$/.test(raw)) return '—';
  const n = Number(raw);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function windowOf(from: string, to: string): { from?: string; to?: string } {
  const start = from ? `${from}T00:00:00.000Z` : undefined;
  const end = to ? new Date(Date.parse(`${to}T00:00:00.000Z`) + 86_400_000).toISOString() : undefined;
  return { ...(start ? { from: start } : {}), ...(end ? { to: end } : {}) };
}
export const windowProblem = (from: string, to: string) => Boolean(from && to && from > to);

export type JobFilters = { from?: string; to?: string; status?: string; assetId?: string };

export function rangeParts(job: { filters: JobFilters }): {
  from: string | null;
  to: string | null;
  status: string | null;
  asset: string | null;
} {
  const to = job.filters.to ? utcDay(Date.parse(job.filters.to) - 1) : null;
  return { from: job.filters.from?.slice(0, 10) ?? null, to, status: job.filters.status ?? null, asset: job.filters.assetId ?? null };
}

export const isBuilding = (job: Pick<ExportJob, 'status'>) => job.status === 'queued' || job.status === 'running';
export const canDelete = (job: Pick<ExportJob, 'status'>) => job.status !== 'running' && job.status !== 'expired';

const KNOWN_STATUS = {
  chipPayment: paymentStatuses as readonly string[],
  chipSettlement: settlementStatuses as readonly string[],
  chipDispute: disputeStatuses as readonly string[],
} as const;
export function statusWord(kind: ExportKind | string | undefined, status: string): string {
  const family = kind === 'disputes' ? 'chipDispute' : kind === 'settlements' || kind === 'payouts' ? 'chipSettlement' : 'chipPayment';
  if (KNOWN_STATUS[family].includes(status)) return portalCopy.t(`${family}_${status}` as Parameters<typeof portalCopy.t>[0], {} as never);
  const words = status.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
