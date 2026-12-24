import type { Sql } from 'postgres';
import { createJobHost, noteJobIdle, type JobHost } from '../futures/job-host.js';
import type { OwnerFeeSchedule } from './fee-schedule.js';
import { programmeSince, runTierSnapshot } from './fee-tier-store.js';
import { lastSnapshotInstant } from './fee-tiers.js';

export interface FeeTierJobsDeps {
  sql: Sql;
  scheduleAt(at: Date): Promise<OwnerFeeSchedule>;
  bootSchedule: OwnerFeeSchedule;
  intervalMs: number | null;
  now?: () => Date;
  onError?: (name: string, err: unknown) => void;
  onResult?: (result: FeeTierTickResult) => void;
}

export type FeeTierTickResult =
  | { readonly outcome: 'no_programme' | 'no_snapshot_time' | 'not_due' }
  | { readonly outcome: 'written' | 'already_written'; readonly instant: string; readonly accounts: number };

export interface FeeTierJobsHandle {
  host: JobHost;
  tick(): Promise<FeeTierTickResult>;
  stop(): void;
}

export function startFeeTierJobs(deps: FeeTierJobsDeps): FeeTierJobsHandle {
  const host = createJobHost({ onError: deps.onError });
  const now = deps.now ?? (() => new Date());

  async function tick(): Promise<FeeTierTickResult> {
    const at = now();
    const schedule = await deps.scheduleAt(at);
    const program = schedule.published === true ? schedule.tierProgram : null;
    if (!program || schedule.published !== true) return { outcome: 'no_programme' };
    if (program.snapshotTimeUtc === null) return { outcome: 'no_snapshot_time' };
    const since = await programmeSince(deps.sql, deps.bootSchedule, at);
    const instant = lastSnapshotInstant(program, since, at);
    if (!instant) return { outcome: 'not_due' };
    const run = await runTierSnapshot(deps.sql, program, schedule.version, instant);
    return { outcome: run.written ? 'written' : 'already_written', instant: instant.toISOString(), accounts: run.accounts };
  }

  if (deps.intervalMs !== null && Number.isInteger(deps.intervalMs) && deps.intervalMs > 0) {
    host.every('spot.fee_tier_snapshot', deps.intervalMs, async () => {
      const result = await tick();
      deps.onResult?.(result);
      if (result.outcome !== 'written') noteJobIdle(30_000);
    });
  }
  return { host, tick, stop: () => host.stopAll() };
}
