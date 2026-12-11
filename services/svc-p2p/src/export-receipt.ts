import { EXPORT_FORMATS } from '@intafaced/contracts/p2p-procedures';

export interface ExportPolicy {
  readonly maxRangeDays?: number;
  readonly maxRows?: number;
  readonly exportDailyQuota?: number;
  readonly receiptDailyQuota?: number;
  readonly receiptPerTradeQuota?: number;
}

export const RECEIPT_QUOTA_LOCK_CLASS = 8_140_714;

export const EXPORT_QUOTA_LOCK_CLASS = 8_140_715;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export type ExportPolicyCode =
  | 'p2p.config_unset'
  | 'p2p.export_format_unbuilt'
  | 'p2p.export_range_too_large'
  | 'p2p.export_too_many_rows'
  | 'p2p.export_quota_reached'
  | 'p2p.receipt_quota_reached'
  | 'p2p.receipt_not_available';

export class ExportPolicyError extends Error {
  constructor(
    message: string,
    readonly code: ExportPolicyCode,
  ) {
    super(message);
    this.name = 'ExportPolicyError';
  }
}

export function requireSetting(value: number | undefined, name: string): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) {
    throw new ExportPolicyError(`p2p.config_unset: ${name}`, 'p2p.config_unset');
  }
  return value;
}

export function assertFormatBuilt(format: ExportFormat): 'csv' {
  if (format !== 'csv') {
    throw new ExportPolicyError(`p2p.export_format_unbuilt: ${format}`, 'p2p.export_format_unbuilt');
  }
  return format;
}

const DAY_MS = 86_400_000;

export function assertRangeWithinCap(from: Date, to: Date, maxRangeDays: number): void {
  if (to.getTime() - from.getTime() > maxRangeDays * DAY_MS) {
    throw new ExportPolicyError(`p2p.export_range_too_large: at most ${maxRangeDays} days per file`, 'p2p.export_range_too_large');
  }
}

export function assertRowsWithinCap(rows: number, maxRows: number): void {
  if (rows > maxRows) {
    throw new ExportPolicyError(`p2p.export_too_many_rows: ${rows} rows, at most ${maxRows} per file`, 'p2p.export_too_many_rows');
  }
}

export function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
