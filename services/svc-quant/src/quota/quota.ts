import type { Queryable } from '@intafaced/db';
import type { QuantQuotaResource, QuantSandboxLimit } from '@intafaced/contracts';
import { QUANT_QUOTA_RESOURCES, QUANT_SANDBOX_LIMITS } from '@intafaced/contracts/quant-algo';
import type { AccountCounts } from './counts.js';
import { QUANT_QUOTA_EXCEEDED, QUANT_QUOTA_PROFILE_UNSET, QUANT_QUOTA_UNSET, QuantError } from '../errors.js';

export const QUOTA_RESOURCES = QUANT_QUOTA_RESOURCES;
export type QuotaResource = QuantQuotaResource;

const QUOTA_RESOURCE_NAMES: Record<QuotaResource, string> = {
  strategies: 'saved strategies',
  versions: 'versions per strategy',
  concurrent_runs: 'concurrent runs',
  paper_runs: 'paper runs',
  runs: 'stored runs',
  log_lines: 'stored log lines',
  storage: 'source and result storage in bytes',
  collaborators: 'collaborators per strategy',
  notifications: 'notifications per day',
};

export function isQuotaResource(value: string): value is QuotaResource {
  return (QUOTA_RESOURCES as readonly string[]).includes(value);
}

export const SANDBOX_LIMITS = QUANT_SANDBOX_LIMITS;
export type SandboxLimit = QuantSandboxLimit;

export const SANDBOX_LIMIT_NAMES: Record<SandboxLimit, string> = {
  wall_clock_ms: 'wall-clock time per run in milliseconds',
  memory_bytes: 'memory per run in bytes',
  output_bytes: 'log output per run in bytes',
};

export function isSandboxLimit(value: string): value is SandboxLimit {
  return (SANDBOX_LIMITS as readonly string[]).includes(value);
}

export interface SandboxLimitRow {
  readonly limit: SandboxLimit;
  readonly value: bigint | null;
  readonly setAt: string;
}

export interface QuotaNeed {
  readonly resource: QuotaResource;
  readonly used: bigint;
  readonly adding: bigint;
}

export interface AppliedProfile {
  readonly name: string;
  readonly source: 'assigned' | 'default';
}

export interface QuotaLimitRow {
  readonly resource: QuotaResource;
  readonly limit: bigint | null;
  readonly setAt: string;
}

export interface QuotaGate {
  lock(db: Queryable | null, accountId: string, resources: readonly QuotaResource[]): Promise<void>;
  check(db: Queryable | null, accountId: string, needs: readonly QuotaNeed[]): Promise<void>;
}

export interface QuotaRepository {
  applied(accountId: string): Promise<AppliedProfile | null>;
  counts(accountId: string): Promise<AccountCounts>;
  limits(profile: string): Promise<readonly QuotaLimitRow[]>;
  sandboxLimits(profile: string): Promise<readonly SandboxLimitRow[]>;
  setSandboxLimit(input: {
    readonly profile: string;
    readonly limit: SandboxLimit;
    readonly value: bigint | null;
    readonly reason: string;
    readonly actor: string;
    readonly idempotencyKey: string;
  }): Promise<{ readonly profile: string; readonly limit: SandboxLimit; readonly value: bigint | null; readonly setAt: string }>;
  set(input: {
    readonly profile: string;
    readonly resource: QuotaResource;
    readonly limit: bigint | null;
    readonly reason: string;
    readonly actor: string;
    readonly idempotencyKey: string;
  }): Promise<{ readonly profile: string; readonly resource: QuotaResource; readonly limit: bigint | null; readonly setAt: string }>;
  assign(input: {
    readonly accountId: string;
    readonly profile: string;
    readonly reason: string;
    readonly actor: string;
    readonly idempotencyKey: string;
  }): Promise<{ readonly accountId: string; readonly profile: string; readonly assignedAt: string }>;
  tiers(): Promise<readonly TierRow[]>;
  setTier(input: {
    readonly profile: string;
    readonly dataFreshnessSeconds: bigint | null;
    readonly priorityClass: bigint | null;
    readonly published: boolean;
    readonly reason: string;
    readonly actor: string;
    readonly idempotencyKey: string;
  }): Promise<TierWrite>;
}

export interface TierRow {
  readonly profile: string;
  readonly dataFreshnessSeconds: bigint | null;
  readonly priorityClass: bigint | null;
  readonly setAt: string;
}

export interface TierWrite extends TierRow {
  readonly published: boolean;
}

export function judgeNeeds(
  profile: AppliedProfile | null,
  limitOf: (resource: QuotaResource) => bigint | null,
  needs: readonly QuotaNeed[],
): void {
  if (needs.length === 0) return;
  if (!profile) throw new QuantError(QUANT_QUOTA_PROFILE_UNSET, 'no quota profile applies to this account: the default profile is not set');
  const ordered = [...needs].sort((a, b) => QUOTA_RESOURCES.indexOf(a.resource) - QUOTA_RESOURCES.indexOf(b.resource));
  for (const need of ordered) {
    const limit = limitOf(need.resource);
    if (limit === null) {
      throw new QuantError(QUANT_QUOTA_UNSET, `${need.resource}: the limit for ${QUOTA_RESOURCE_NAMES[need.resource]} is not set`);
    }
    if (need.used + need.adding > limit) {
      throw new QuantError(QUANT_QUOTA_EXCEEDED, `${need.resource}: ${need.used} used of ${limit} allowed`);
    }
  }
}

export function parseWhole(field: string, raw: string | null | undefined): bigint | null {
  const text = raw?.trim() ?? '';
  if (!text) return null;
  if (!/^\d{1,18}$/.test(text)) throw new QuantError('quant.params_invalid', `${field} — a whole number of at most 18 digits, or blank`);
  return BigInt(text);
}

export function parseLimit(raw: string | null | undefined): bigint | null {
  const text = raw?.trim() ?? '';
  if (!text) return null;
  if (!/^\d{1,18}$/.test(text)) throw new QuantError('quant.params_invalid', 'limit — a whole number of at most 18 digits, or blank');
  return BigInt(text);
}

export interface QuotaSeed {
  readonly profile: string;
  readonly limits: Readonly<Partial<Record<QuotaResource, string>>>;
  readonly sandbox?: Readonly<Partial<Record<SandboxLimit, string>>>;
}

export function parseQuotaSeed(raw: string | undefined): QuotaSeed | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error('QUANT_TEST_QUOTA_SEED is not JSON', { cause });
  }
  const rec = parsed as { profile?: unknown; limits?: unknown };
  if (typeof rec.profile !== 'string' || !/^TEST\b/.test(rec.profile)) {
    throw new Error('QUANT_TEST_QUOTA_SEED seeds only a profile whose name starts with TEST');
  }
  if (!rec.limits || typeof rec.limits !== 'object') throw new Error('QUANT_TEST_QUOTA_SEED needs limits');
  const limits: Partial<Record<QuotaResource, string>> = {};
  for (const [resource, value] of Object.entries(rec.limits as Record<string, unknown>)) {
    if (!isQuotaResource(resource)) throw new Error(`QUANT_TEST_QUOTA_SEED names an unknown resource ${resource}`);
    if (typeof value !== 'string' || !/^\d{1,18}$/.test(value)) throw new Error(`QUANT_TEST_QUOTA_SEED ${resource} is not a whole number`);
    limits[resource] = value;
  }
  const sandbox: Partial<Record<SandboxLimit, string>> = {};
  const rawSandbox = (parsed as { sandbox?: unknown }).sandbox;
  if (rawSandbox !== undefined) {
    if (!rawSandbox || typeof rawSandbox !== 'object') throw new Error('QUANT_TEST_QUOTA_SEED sandbox is not an object');
    for (const [limit, value] of Object.entries(rawSandbox as Record<string, unknown>)) {
      if (!isSandboxLimit(limit)) throw new Error(`QUANT_TEST_QUOTA_SEED names an unknown sandbox limit ${limit}`);
      if (typeof value !== 'string' || !/^\d{1,18}$/.test(value))
        throw new Error(`QUANT_TEST_QUOTA_SEED sandbox ${limit} is not a whole number`);
      sandbox[limit] = value;
    }
  }
  return { profile: rec.profile, limits, sandbox };
}
