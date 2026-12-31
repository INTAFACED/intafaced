import type { Sql } from 'postgres';
import { assistantRunObserved, type PayloadOf } from '@intafaced/events';
import type { SignalRuns } from './signal-runs.js';

type Seen = PayloadOf<'assistantRunObserved'>;
type Reader = Pick<SignalRuns, 'exposureAtStop'>;
type Row = { user_id: string; run_id: string; reason: string; ended_at: Date };

/** This observation is private to the job. Its owner's stop notification remains a single separate event. */
export async function observePositions(
  sql: Sql,
  runs: Reader,
  {
    tell,
    now,
  }: {
    tell: (seen: Seen) => Promise<void>;
    now: () => Date;
  },
): Promise<void> {
  const at = now();
  // A grant lasts at most one day. Rotate through uncertain accounts, including after a restart.
  const rows = await sql<Row[]>`
    SELECT s.user_id,s.run_id::text,r.end_reason AS reason,r.stopped_at AS ended_at
    FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id,run_id)
    WHERE r.stopped_at >= ${new Date(at.getTime() - 86400000)}
      AND substring(s.run_id::text,15,1)='8' AND r.end_reason IS NOT NULL AND NOT s.position_clear
      AND (s.position_seen_at IS NULL OR s.position_seen_at < ${new Date(at.getTime() - 5000)})
    ORDER BY s.position_seen_at NULLS FIRST, r.stopped_at LIMIT 32`;
  for (let start = 0; start < rows.length; start += 8) {
    await Promise.all(
      rows.slice(start, start + 8).map(async (row) => {
        const reason = assistantRunObserved.schema.shape.reason.safeParse(row.reason);
        if (!reason.success) return;
        const seenAt = now();
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<'unknown'>((resolve) => {
          timer = setTimeout(() => resolve('unknown'), 2000);
        });
        const state = await Promise.race([runs.exposureAtStop(row.user_id, row.run_id), late])
          .catch(() => 'unknown' as const)
          .finally(() => clearTimeout(timer));
        await tell({
          userId: row.user_id,
          runId: row.run_id,
          reason: reason.data,
          endedAt: row.ended_at.toISOString(),
          exposure: { at: seenAt.toISOString(), state },
        });
        await sql`UPDATE trade.quant_signal_runs SET position_seen_at=${seenAt},position_clear=${state === 'closed'}
        WHERE user_id=${row.user_id} AND run_id=${row.run_id} AND NOT position_clear
        AND (position_seen_at IS NULL OR position_seen_at < ${seenAt})`;
      }),
    );
  }
}
