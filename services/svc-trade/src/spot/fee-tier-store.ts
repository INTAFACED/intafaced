import type { Sql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { REGULAR_FEE_TIER, type OwnerFeeSchedule } from './fee-schedule.js';
import { tierForVolume, tierSnapshotKey, volumeWindow, type FeeTierProgram } from './fee-tiers.js';
import { HOUSE_MM_USER_UUID } from './ids.js';
import { passInForce, type TierPassRow } from './tier-passes.js';

export const VOLUME_EXCLUSIONS = ['other_quotes', 'futures_and_options', 'bots_and_copy', 'sub_accounts', 'assets'] as const;

export interface CountedVolume {
  readonly volume: string;
  readonly fills: number;
}

export interface TierSnapshotRow {
  readonly key: string;
  readonly instant: string;
  readonly tierId: string;
  readonly volume30d: string;
  readonly countedFills: number;
  readonly scheduleVersion: string;
}

export function isPlacedForThem(clientOrderId: string | null | undefined): boolean {
  return clientOrderId != null && (clientOrderId.startsWith('algo:') || clientOrderId.includes('/client/'));
}

const countedFill = (sql: Sql, quotes: readonly string[]) => sql`
  o.tier_volume
  AND m.kind = 'spot'
  AND NOT m.paper
  AND m.quote_asset IN ${sql(quotes as string[])}
  AND f.user_id <> ${HOUSE_MM_USER_UUID}
  AND o.sub_account_id IS NULL
`;

export async function countedVolume(sql: Sql, program: FeeTierProgram, userId: string, from: Date, to: Date): Promise<CountedVolume> {
  const [row] = await sql<Array<{ volume: string | null; fills: number }>>`
    SELECT coalesce(sum(f.quote_amount), 0)::text AS volume, count(*)::int AS fills
      FROM trade.fills f
      JOIN trade.orders o ON o.id = f.order_id
      JOIN trade.markets m ON m.id = f.market_id
     WHERE f.user_id = ${userId}
       AND f.ts >= ${from.toISOString()} AND f.ts < ${to.toISOString()}
       AND ${countedFill(sql, program.volumeQuotes)}`;
  return { volume: formatAmount(parseAmount(row?.volume ?? '0')), fills: row?.fills ?? 0 };
}

export async function runTierSnapshot(
  sql: Sql,
  program: FeeTierProgram,
  scheduleVersion: string,
  instant: Date,
): Promise<{ accounts: number; written: boolean }> {
  const [done] = await sql<
    Array<{ accounts: number }>
  >`SELECT accounts FROM trade.fee_tier_snapshot_runs WHERE instant = ${instant.toISOString()}`;
  if (done) return { accounts: done.accounts, written: false };
  const { from, to } = volumeWindow(instant);
  const volumes = await sql<Array<{ user_id: string; volume: string; fills: number }>>`
    SELECT f.user_id::text AS user_id, sum(f.quote_amount)::text AS volume, count(*)::int AS fills
      FROM trade.fills f
      JOIN trade.orders o ON o.id = f.order_id
      JOIN trade.markets m ON m.id = f.market_id
     WHERE f.ts >= ${from.toISOString()} AND f.ts < ${to.toISOString()}
       AND ${countedFill(sql, program.volumeQuotes)}
     GROUP BY f.user_id`;
  const above = await sql<Array<{ user_id: string }>>`
    SELECT s.user_id::text AS user_id
      FROM trade.fee_tier_snapshots s
     WHERE s.instant = (SELECT max(r.instant) FROM trade.fee_tier_snapshot_runs r WHERE r.instant < ${instant.toISOString()})
       AND s.tier_id <> ${REGULAR_FEE_TIER}`;
  const figures = new Map(volumes.map((row) => [row.user_id, row]));
  for (const { user_id } of above) if (!figures.has(user_id)) figures.set(user_id, { user_id, volume: '0', fills: 0 });

  const rows = [...figures.values()].map((row) => {
    const volume = parseAmount(row.volume);
    return {
      key: tierSnapshotKey(instant, row.user_id),
      instant: instant.toISOString(),
      user_id: row.user_id,
      tier_id: tierForVolume(program, volume),
      volume_30d: formatAmount(volume),
      counted_fills: row.fills,
      schedule_version: scheduleVersion,
    };
  });
  await sql.begin(async (tx) => {
    for (let at = 0; at < rows.length; at += 500) {
      await tx`INSERT INTO trade.fee_tier_snapshots ${tx(rows.slice(at, at + 500))} ON CONFLICT (key) DO NOTHING`;
    }
    await tx`
      INSERT INTO trade.fee_tier_snapshot_runs (instant, schedule_version, accounts)
      VALUES (${instant.toISOString()}, ${scheduleVersion}, ${rows.length})
      ON CONFLICT (instant) DO NOTHING`;
  });
  return { accounts: rows.length, written: true };
}

export async function snapshotInForce(sql: Sql, userId: string, at: Date): Promise<TierSnapshotRow | null> {
  const [run] = await sql<Array<{ instant: Date }>>`
    SELECT instant FROM trade.fee_tier_snapshot_runs WHERE completed_at <= ${at.toISOString()} ORDER BY instant DESC LIMIT 1`;
  if (!run) return null;
  const [row] = await sql<SnapshotDbRow[]>`
    SELECT key, instant, tier_id, volume_30d::text AS volume_30d, counted_fills, schedule_version
      FROM trade.fee_tier_snapshots
     WHERE user_id = ${userId} AND instant = ${run.instant.toISOString()}`;
  return row ? present(row) : null;
}

export interface VipTrialRow {
  readonly applicationId: string;
  readonly tierId: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

export async function trialsInForce(sql: Sql, userId: string, at: Date): Promise<VipTrialRow[]> {
  const rows = await sql<Array<{ application_id: string; tier_id: string; starts_at: Date; ends_at: Date }>>`
    SELECT application_id::text AS application_id, tier_id, starts_at, ends_at
      FROM trade.vip_trials
     WHERE user_id = ${userId} AND starts_at <= ${at.toISOString()} AND ends_at > ${at.toISOString()}
     ORDER BY ends_at DESC, application_id`;
  return rows.map((row) => ({
    applicationId: row.application_id,
    tierId: row.tier_id,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
  }));
}

export async function feeTierAt(sql: Sql, schedule: OwnerFeeSchedule, userId: string, at: Date): Promise<string> {
  if (schedule.published !== true || !schedule.tierProgram) return REGULAR_FEE_TIER;
  const [snapshot, trials, pass] = await Promise.all([
    snapshotInForce(sql, userId, at),
    trialsInForce(sql, userId, at),
    passInForce(sql, userId, at),
  ]);
  return tierOf(schedule, snapshot, trials, pass);
}

export function tierOf(
  schedule: OwnerFeeSchedule,
  snapshot: TierSnapshotRow | null,
  trials: readonly VipTrialRow[] = [],
  pass: Pick<TierPassRow, 'tierId'> | null = null,
): string {
  if (schedule.published !== true || !schedule.tierProgram) return REGULAR_FEE_TIER;
  const order = schedule.tierProgram.thresholds.map((threshold) => threshold.tierId);
  const named = [snapshot?.tierId, ...trials.map((trial) => trial.tierId), pass?.tierId].filter(
    (tier): tier is string => !!tier && order.includes(tier),
  );
  return named.reduce<string>((best, tier) => (order.indexOf(tier) > order.indexOf(best) ? tier : best), REGULAR_FEE_TIER);
}

export function trialGiving(tier: string, trials: readonly VipTrialRow[]): VipTrialRow | null {
  return trials.find((trial) => trial.tierId === tier) ?? null;
}

interface SnapshotDbRow {
  key: string;
  instant: Date;
  tier_id: string;
  volume_30d: string;
  counted_fills: number;
  schedule_version: string;
}

const present = (row: SnapshotDbRow): TierSnapshotRow => ({
  key: row.key,
  instant: row.instant.toISOString(),
  tierId: row.tier_id,
  volume30d: formatAmount(parseAmount(row.volume_30d)),
  countedFills: row.counted_fills,
  scheduleVersion: row.schedule_version,
});

export async function snapshotsOf(sql: Sql, userId: string, limit: number): Promise<TierSnapshotRow[]> {
  const rows = await sql<SnapshotDbRow[]>`
    SELECT s.key, s.instant, s.tier_id, s.volume_30d::text AS volume_30d, s.counted_fills, s.schedule_version
      FROM trade.fee_tier_snapshots s
      JOIN trade.fee_tier_snapshot_runs r ON r.instant = s.instant
     WHERE s.user_id = ${userId}
     ORDER BY s.instant DESC
     LIMIT ${limit}`;
  return rows.map(present);
}

export async function programmeSince(sql: Sql, boot: OwnerFeeSchedule, at: Date): Promise<Date | null> {
  const rows = await sql<Array<{ effective_at: Date; has_programme: boolean }>>`
    SELECT effective_at, coalesce(jsonb_typeof(schedule->'tierProgram') = 'object', false) AS has_programme
      FROM trade.fee_schedule_versions
     WHERE effective_at <= ${at.toISOString()}
     ORDER BY effective_at DESC, version DESC`;
  let since: Date | null = null;
  for (const row of rows) {
    if (!row.has_programme) return since;
    since = row.effective_at;
  }
  return boot.published === true && boot.tierProgram ? null : since;
}
