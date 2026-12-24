import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';

export type TierPassEnd = 'expired' | 'replaced';

export interface TierPassRow {
  readonly passKey: string;
  readonly campaignId: string;
  readonly tierId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly grantedAt: string;
  readonly endedAt: string | null;
  readonly endReason: TierPassEnd | null;
  readonly replacedBy: string | null;
}

export const TIER_PASS_MAX_SECONDS = 366 * 86_400;
export const TIER_PASS_MIN_SECONDS = 60;

const tierPassKey = (campaignId: string, userId: string): string => `trial-pass:${campaignId}:${userId}`;

interface DbRow {
  pass_key: string;
  campaign_id: string;
  tier_id: string;
  starts_at: Date;
  ends_at: Date;
  created_at: Date;
  ended_at: Date | null;
  end_reason: TierPassEnd | null;
  replaced_by: string | null;
}

const present = (row: DbRow): TierPassRow => ({
  passKey: row.pass_key,
  campaignId: row.campaign_id,
  tierId: row.tier_id,
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  grantedAt: row.created_at.toISOString(),
  endedAt: row.ended_at?.toISOString() ?? null,
  endReason: row.end_reason,
  replacedBy: row.replaced_by,
});

const COLUMNS = 'pass_key, campaign_id, tier_id, starts_at, ends_at, created_at, ended_at, end_reason, replaced_by';

export interface GrantTierPass {
  readonly userId: string;
  readonly campaignId: string;
  readonly tierId: string;
  readonly seconds: number;
  readonly scheduleVersion: string;
  readonly grantedBy: string;
  readonly at: Date;
}

export interface GrantedTierPass {
  readonly pass: TierPassRow;
  readonly granted: boolean;
  readonly replaced: TierPassRow | null;
}

const EMPTY_TIER_PASS_CACHE_MS = 30_000;
const tierPassIdleState = new WeakMap<Sql, { emptyUntil: number; atMs: number; hasGranted: boolean }>();

export async function grantTierPass(sql: Sql, input: GrantTierPass): Promise<GrantedTierPass> {
  tierPassIdleState.set(sql, { emptyUntil: 0, atMs: 0, hasGranted: true });
  const key = tierPassKey(input.campaignId, input.userId);
  const at = input.at.toISOString();
  const ends = new Date(input.at.getTime() + input.seconds * 1000).toISOString();
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`tier-pass:${input.userId}`}, 0))`;
    const [existing] = await tx<DbRow[]>`SELECT ${tx.unsafe(COLUMNS)} FROM trade.tier_passes WHERE pass_key = ${key}`;
    if (existing) return { pass: present(existing), granted: false, replaced: null };
    const replaced = await tx<DbRow[]>`
      UPDATE trade.tier_passes
         SET ended_at = ${at}, end_reason = 'replaced', replaced_by = ${key}
       WHERE user_id = ${input.userId} AND ended_at IS NULL AND starts_at <= ${at} AND ends_at > ${at}
      RETURNING ${tx.unsafe(COLUMNS)}`;
    const [row] = await tx<DbRow[]>`
      INSERT INTO trade.tier_passes (id, pass_key, user_id, campaign_id, tier_id, starts_at, ends_at, schedule_version, granted_by, created_at)
      VALUES (${randomUUID()}, ${key}, ${input.userId}, ${input.campaignId}, ${input.tierId}, ${at}, ${ends},
              ${input.scheduleVersion}, ${input.grantedBy}, ${at})
      RETURNING ${tx.unsafe(COLUMNS)}`;
    return { pass: present(row!), granted: true, replaced: replaced[0] ? present(replaced[0]) : null };
  });
}

export async function endExpiredPasses(sql: Sql, at: Date, userId?: string): Promise<TierPassRow[]> {
  const state = tierPassIdleState.get(sql);
  const nowWall = Date.now();
  const atMs = at.getTime();
  if (!userId && state && !state.hasGranted && nowWall < state.emptyUntil && Math.abs(atMs - state.atMs) < EMPTY_TIER_PASS_CACHE_MS) {
    return [];
  }
  const rows = await sql<DbRow[]>`
    UPDATE trade.tier_passes
       SET ended_at = ends_at, end_reason = 'expired'
     WHERE ended_at IS NULL AND ends_at <= ${at.toISOString()} ${userId ? sql`AND user_id = ${userId}` : sql``}
    RETURNING ${sql.unsafe(COLUMNS)}`;
  if (!userId && rows.length === 0 && !state?.hasGranted) {
    tierPassIdleState.set(sql, { emptyUntil: nowWall + EMPTY_TIER_PASS_CACHE_MS, atMs, hasGranted: false });
  }
  return rows.map(present);
}

export async function passInForce(sql: Sql, userId: string, at: Date): Promise<TierPassRow | null> {
  const [row] = await sql<DbRow[]>`
    SELECT ${sql.unsafe(COLUMNS)} FROM trade.tier_passes
     WHERE user_id = ${userId} AND starts_at <= ${at.toISOString()} AND ends_at > ${at.toISOString()}
       AND (ended_at IS NULL OR ended_at > ${at.toISOString()})
     ORDER BY starts_at DESC, pass_key
     LIMIT 1`;
  return row ? present(row) : null;
}

export async function passesOf(sql: Sql, userId: string, limit: number): Promise<TierPassRow[]> {
  const rows = await sql<DbRow[]>`
    SELECT ${sql.unsafe(COLUMNS)} FROM trade.tier_passes WHERE user_id = ${userId}
     ORDER BY created_at DESC, pass_key LIMIT ${limit}`;
  return rows.map(present);
}
