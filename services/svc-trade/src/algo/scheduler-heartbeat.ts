import { hostname } from 'node:os';
import type { Sql } from 'postgres';

export const HEARTBEAT_FRESH_INTERVALS = 3;

const SCHEDULER_REASONS = ['jobs_disabled', 'heartbeat_unknown', 'heartbeat_stale', 'jobs_interval_unset'] as const;

export type SchedulerReason = (typeof SCHEDULER_REASONS)[number];

export interface AlgoSchedulerView {
  readonly running: boolean | null;
  readonly reason: SchedulerReason | null;
}

export function schedulerInstanceId(): string {
  return `${hostname()}:${process.pid}`;
}

export function readSchedulerState(input: {
  readonly jobsEnabled: boolean;
  readonly intervalMs: number | null;
  readonly newestTickAt: Date | null;
  readonly now: Date;
}): AlgoSchedulerView {
  if (!input.jobsEnabled) return { running: false, reason: 'jobs_disabled' };
  if (input.intervalMs == null || !Number.isInteger(input.intervalMs) || input.intervalMs < 1) {
    return { running: null, reason: 'jobs_interval_unset' };
  }
  if (input.newestTickAt == null) return { running: null, reason: 'heartbeat_unknown' };
  const ageMs = input.now.getTime() - input.newestTickAt.getTime();
  if (ageMs > HEARTBEAT_FRESH_INTERVALS * input.intervalMs) return { running: false, reason: 'heartbeat_stale' };
  return { running: true, reason: null };
}

export async function recordSchedulerHeartbeat(sql: Sql, instanceId: string, at: Date): Promise<void> {
  await sql`
    INSERT INTO algo_scheduler_heartbeat (instance_id, last_tick_at)
    VALUES (${instanceId}, ${at})
    ON CONFLICT (instance_id) DO UPDATE SET last_tick_at = EXCLUDED.last_tick_at
  `;
  const host = instanceId.slice(0, instanceId.lastIndexOf(':') + 1);
  if (host !== '') {
    await sql`
      DELETE FROM algo_scheduler_heartbeat
      WHERE instance_id <> ${instanceId} AND left(instance_id, ${host.length}) = ${host}
    `;
  }
}

export async function newestSchedulerHeartbeat(sql: Sql): Promise<Date | null> {
  const rows = await sql<Array<{ at: Date | null }>>`
    SELECT MAX(last_tick_at) AS at FROM algo_scheduler_heartbeat
  `;
  const at = rows[0]?.at ?? null;
  return at == null ? null : new Date(at);
}
