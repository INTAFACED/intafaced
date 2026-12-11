import type { PayExportKind } from '@intafaced/contracts';
import { PAY_EXPORT_KINDS } from '@intafaced/contracts/pay-portal-reads';
import { resolveExportColumns, type ExportFilters } from './exports.js';
import { MerchantOpsError } from './errors.js';
import { assertPermission, type MerchantCaller } from './roles.js';

const DATE_BASIS = {
  payments: 'created',
  settlements: 'created',
  payouts: 'created',
  refunds: 'occurred',
  ledger_statement: 'none',
  disputes: 'opened',
  fees: 'recorded',
} as const satisfies Record<PayExportKind, 'created' | 'occurred' | 'opened' | 'recorded' | 'none'>;

const REPORT_FORMATS = ['csv'] as const;

const unknownZone = () => new MerchantOpsError('pay.export_time_zone_unknown', 'bad_request');
const badPeriod = () => new MerchantOpsError('pay.export_filter_invalid', 'bad_request');

export function assertTimeZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
  } catch {
    throw unknownZone();
  }
}

function zoneOffsetMs(t: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(t / 1000) * 1000;
}

export function zonedMidnight(day: string, timeZone: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw badPeriod();
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const check = new Date(wall);
  if (check.getUTCFullYear() !== Number(m[1]) || check.getUTCMonth() !== Number(m[2]) - 1 || check.getUTCDate() !== Number(m[3]))
    throw badPeriod();
  const DAY_MS = 86_400_000;
  const offsets = [...new Set([-DAY_MS, 0, DAY_MS].map((d) => zoneOffsetMs(wall + d, timeZone)))];
  const localAt = (t: number) => t + zoneOffsetMs(t, timeZone);
  const exact = offsets.map((o) => wall - o).filter((t) => localAt(t) === wall);
  if (exact.length > 0) return new Date(Math.min(...exact));
  let lo = wall - Math.max(...offsets);
  let hi = wall - Math.min(...offsets);
  if (localAt(lo) >= wall || localAt(hi) < wall) throw badPeriod();
  while (hi - lo > 1000) {
    const mid = lo + Math.max(1000, Math.floor((hi - lo) / 2000) * 1000);
    if (localAt(mid) >= wall) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

export interface ZonedPeriod {
  readonly fromDay: string;
  readonly toDay: string;
  readonly timeZone: string;
}

function nextDay(day: string): string {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
}

export function zonedFilters(filters: ExportFilters, period: ZonedPeriod, now: Date): ExportFilters {
  if (filters.from !== undefined || filters.to !== undefined) throw badPeriod();
  const zone = assertTimeZone(period.timeZone);
  const from = zonedMidnight(period.fromDay, zone);
  zonedMidnight(period.toDay, zone);
  const to = zonedMidnight(nextDay(period.toDay), zone);
  if (from.getTime() >= to.getTime()) throw badPeriod();
  if (from.getTime() > now.getTime()) throw new MerchantOpsError('pay.export_period_future', 'bad_request');
  return { ...filters, from: from.toISOString(), to: to.toISOString() };
}

export function reportOptions(caller: MerchantCaller) {
  assertPermission(caller, 'exports.read');
  const role = caller.role;
  return {
    formats: [...REPORT_FORMATS],
    timeZones: 'iana' as const,
    kinds: PAY_EXPORT_KINDS.map((kind) => ({
      kind,
      dateBasis: DATE_BASIS[kind],
      columns: resolveExportColumns(kind, role, undefined),
    })),
  };
}
