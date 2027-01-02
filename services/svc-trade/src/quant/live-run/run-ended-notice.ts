import { logLine } from '@intafaced/feature-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { EventBus, PayloadOf } from '@intafaced/events';
import { EVERY_MARKET } from './run-limits.js';

type Notice = PayloadOf<'strategyRunEnded'>;
/** The ends that nobody asked for. Whoever stopped a run, or froze their account, knows. */
const BY_ITSELF = [
  'attempts_exhausted',
  'daily_loss',
  'total_loss',
  'person_daily_loss',
  'unprotected',
  'strategy_failed',
  'day_unread',
  'service_away',
  'trader_over',
  'trader_unread',
  'end_time',
] as const;
const EVERY_MS = 10_000;

const EndedRow = z.object({
  user_id: z.string(),
  run_id: z.string(),
  symbol: z.string(),
  name: z.string(),
  reason: z.enum(BY_ITSELF),
  ended_at: z.date(),
});

export const busRunEnded =
  (bus: Pick<EventBus, 'publish'>, runs?: { exposureAtStop(userId: string, runId: string): Promise<'closed' | 'closing' | 'unknown'> }) =>
  async (notice: Notice): Promise<void> => {
    let report = notice;
    if (runs) {
      // It says that something is being closed only where something is. A missing account read must never suppress the stop warning.
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<'unknown'>((resolve) => {
        timer = setTimeout(() => resolve('unknown'), 2000);
      });
      const state = await Promise.race([runs.exposureAtStop(notice.userId, notice.runId), late])
        .catch(() => 'unknown' as const)
        .finally(() => clearTimeout(timer));
      report = { ...notice, exposure: { at: new Date().toISOString(), state } };
    }
    await bus.publish('strategyRunEnded', report, { idempotencyKey: notice.endKey });
  };

/** Told before it is written down as told. A stop in between tells it again under the same key, and the person still reads it once. */
export async function tellEnded(sql: Sql, tell: (notice: Notice) => Promise<void>, now: () => Date): Promise<void> {
  const ended = EndedRow.array().parse(
    await sql`
      SELECT s.user_id, s.run_id::text, coalesce(s.symbol, ${EVERY_MARKET}) AS symbol, r.strategy_name AS name, r.end_reason AS reason, r.stopped_at AS ended_at
      FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE s.end_told_at IS NULL AND r.stopped_at IS NOT NULL AND r.end_reason = ANY(${[...BY_ITSELF]})
      ORDER BY r.stopped_at LIMIT 100`,
  );
  for (const one of ended) {
    try {
      await tell({
        endKey: `strategy-run-ended:${one.run_id}`,
        userId: one.user_id,
        runId: one.run_id,
        name: one.name,
        symbol: one.symbol,
        reason: one.reason,
        endedAt: one.ended_at.toISOString(),
      });
      await sql`UPDATE trade.quant_signal_runs SET end_told_at = ${now()} WHERE user_id = ${one.user_id} AND run_id = ${one.run_id}`;
    } catch (error) {
      // One that can't be told holds up none of the others. It stays untold and is tried again.
      warn(error, one.run_id);
    }
  }
}

const warn = (error: unknown, runId?: string) =>
  process.stderr.write(
    logLine({
      level: 'warn',
      msg: 'trade.run_ended_notice.failed',
      runId,
      message: error instanceof Error ? error.message : String(error),
    }),
  );

export function keepTelling(tick: () => Promise<void>): void {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    tick()
      .catch((error: unknown) => warn(error))
      .finally(() => {
        busy = false;
      });
  }, EVERY_MS).unref();
}
