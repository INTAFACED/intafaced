import type { Sql } from 'postgres';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from './fee-schedule.js';

export interface FeeScheduleVersionRow {
  readonly version: string;
  readonly schedule: Record<string, unknown>;
  readonly effectiveAt: string;
  readonly operatorId: string;
  readonly approverId: string;
  readonly reason: string;
  readonly approvalId: string;
  readonly createdAt: string;
}

interface VersionDbRow {
  version: string;
  schedule: Record<string, unknown> | string;
  effective_at: Date;
  operator_id: string;
  approver_id: string;
  reason: string;
  approval_id: string;
  created_at: Date;
}

const DEFAULT_FEE_SCHEDULE_CACHE_MS = 5_000;
let feeScheduleCacheMsOverride: number | null = null;

interface CachedFeeScheduleWindow {
  readonly row: { version: string; schedule: Record<string, unknown> } | null;
  readonly validFromMs: number;
  readonly validUntilMs: number;
  readonly expiresAt: number;
}

interface BoundaryDbRow {
  version: string | null;
  schedule: Record<string, unknown> | string | null;
  effective_at: Date;
  upcoming: boolean;
}

const feeScheduleCache = new WeakMap<Sql, CachedFeeScheduleWindow>();
const feeScheduleEpoch = new WeakMap<Sql, number>();
const parsedScheduleCache = new WeakMap<object, OwnerFeeSchedule>();

function currentCacheMs(): number {
  if (feeScheduleCacheMsOverride !== null) return feeScheduleCacheMsOverride;
  return process.env.VITEST ? 0 : DEFAULT_FEE_SCHEDULE_CACHE_MS;
}

export function invalidateFeeScheduleCache(sql: Sql): void {
  feeScheduleEpoch.set(sql, (feeScheduleEpoch.get(sql) ?? 0) + 1);
  feeScheduleCache.delete(sql);
}

export function setFeeScheduleCacheMsForTest(ms: number | null): void {
  feeScheduleCacheMsOverride = ms;
}

const feeVersionLabel = (version: string): string => `v${version}`;

function parseScheduleObject(raw: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof raw !== 'string') return raw;
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('fee_schedule_versions.schedule is not a JSON object');
  }
  return Object.fromEntries(Object.entries(parsed));
}

function scheduleOf(row: Pick<VersionDbRow, 'version' | 'schedule'>): OwnerFeeSchedule {
  const cached = parsedScheduleCache.get(row);
  if (cached) return cached;
  const body = parseScheduleObject(row.schedule);
  const parsed = parseFeeScheduleJson(JSON.stringify({ ...body, published: true, version: feeVersionLabel(row.version) }));
  parsedScheduleCache.set(row, parsed);
  return parsed;
}

export async function feeScheduleRowAt(sql: Sql, at: Date): Promise<{ version: string; schedule: Record<string, unknown> } | null> {
  const cacheMs = currentCacheMs();
  const atMs = at.getTime();
  if (cacheMs > 0) {
    const hit = feeScheduleCache.get(sql);
    if (hit && Date.now() < hit.expiresAt && atMs >= hit.validFromMs && atMs < hit.validUntilMs) {
      return hit.row;
    }
    const epoch = feeScheduleEpoch.get(sql) ?? 0;
    const atIso = at.toISOString();
    const rows = await sql<BoundaryDbRow[]>`
      (SELECT version::text, schedule, effective_at, false AS upcoming
         FROM trade.fee_schedule_versions
        WHERE effective_at <= ${atIso}
        ORDER BY effective_at DESC, fee_schedule_versions.version DESC
        LIMIT 1)
      UNION ALL
      (SELECT NULL::text AS version, NULL::jsonb AS schedule, effective_at, true AS upcoming
         FROM trade.fee_schedule_versions
        WHERE effective_at > ${atIso}
        ORDER BY effective_at ASC, fee_schedule_versions.version ASC
        LIMIT 1)`;
    const active = rows.find((r) => !r.upcoming);
    const upcoming = rows.find((r) => r.upcoming);
    const row =
      active && active.version !== null && active.schedule !== null
        ? { version: active.version, schedule: parseScheduleObject(active.schedule) }
        : null;
    const validFromMs = active ? new Date(active.effective_at).getTime() : Number.NEGATIVE_INFINITY;
    const validUntilMs = upcoming ? new Date(upcoming.effective_at).getTime() : Number.POSITIVE_INFINITY;
    // Only replace the cached window when no invalidation raced and this lookup covers "now" or advances past the cached window.
    if ((feeScheduleEpoch.get(sql) ?? 0) === epoch) {
      const existing = feeScheduleCache.get(sql);
      const nowMs = Date.now();
      if (!existing || nowMs >= existing.expiresAt || validUntilMs >= existing.validUntilMs) {
        feeScheduleCache.set(sql, { row, validFromMs, validUntilMs, expiresAt: nowMs + cacheMs });
      }
    }
    return row;
  }
  const [row] = await sql<VersionDbRow[]>`
    SELECT version::text, schedule
      FROM trade.fee_schedule_versions
     WHERE effective_at <= ${at.toISOString()}
     ORDER BY effective_at DESC, fee_schedule_versions.version DESC
     LIMIT 1`;
  if (!row) return null;
  return { version: row.version, schedule: parseScheduleObject(row.schedule) };
}

export async function feeScheduleAt(sql: Sql, base: OwnerFeeSchedule, at: Date): Promise<OwnerFeeSchedule> {
  const row = await feeScheduleRowAt(sql, at);
  return row ? scheduleOf(row) : base;
}

function present(row: VersionDbRow): FeeScheduleVersionRow {
  return {
    version: row.version,
    schedule: parseScheduleObject(row.schedule),
    effectiveAt: row.effective_at.toISOString(),
    operatorId: row.operator_id,
    approverId: row.approver_id,
    reason: row.reason,
    approvalId: row.approval_id,
    createdAt: row.created_at.toISOString(),
  };
}

export async function feeScheduleHistory(sql: Sql): Promise<FeeScheduleVersionRow[]> {
  // Admin writes read history right after INSERT; invalidating here clears any cached window immediately.
  invalidateFeeScheduleCache(sql);
  const rows = await sql<VersionDbRow[]>`
    SELECT version::text, schedule, effective_at, operator_id, approver_id, reason, approval_id, created_at
      FROM trade.fee_schedule_versions
     ORDER BY fee_schedule_versions.version ASC`;
  return rows.map(present);
}

export async function latestFeeScheduleVersion(sql: Sql): Promise<string> {
  const [row] = await sql<Array<{ version: string | null }>>`SELECT max(version)::text AS version FROM trade.fee_schedule_versions`;
  return row?.version ?? '0';
}
