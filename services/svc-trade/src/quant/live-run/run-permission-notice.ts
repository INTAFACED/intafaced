import { logLine } from '@intafaced/feature-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { EventBus, PayloadOf } from '@intafaced/events';
import { SERVER_AGENT_RENEW_BEFORE_MS } from '../../venue/server-agent-keys.js';
import { EVERY_MARKET } from './run-limits.js';

type Notice = PayloadOf<'strategyPermissionEnds'>;
const DAY_MS = 24 * 60 * 60_000;

const EndingRow = z.object({
  user_id: z.string(),
  run_id: z.string(),
  symbol: z.string(),
  name: z.string(),
  no: z.number().int(),
  until: z.date(),
  told: z.string().nullable(),
});

export const busPermissionEnds =
  (bus: Pick<EventBus, 'publish'>) =>
  async (notice: Notice): Promise<void> => {
    await bus.publish('strategyPermissionEnds', notice, { idempotencyKey: notice.noticeKey });
  };

/**
 * Tells them two weeks before a permission ends, on its last day, and once it has ended: each of these once, and only while the run still trades. A stop
 * between telling and writing it down tells it again under the same key.
 */
export async function tellPermissionEnds(sql: Sql, tell: (notice: Notice) => Promise<void>, now: () => Date): Promise<void> {
  const at = now().getTime();
  const ending = EndingRow.array().parse(
    await sql`
      SELECT s.user_id, s.run_id::text, coalesce(s.symbol, ${EVERY_MARKET}) AS symbol, r.strategy_name AS name, r.permission_no AS no, r.permission_until AS until, s.permission_told AS told
      FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE r.state IN ('running', 'unknown') AND r.permission = 'active' AND r.permission_until <= ${new Date(at + SERVER_AGENT_RENEW_BEFORE_MS)}
      ORDER BY r.permission_until LIMIT 1000`,
  );
  for (const one of ending) {
    const left = one.until.getTime() - at;
    const when = left <= 0 ? 'over' : left <= DAY_MS ? 'last_day' : 'soon';
    const said = `${one.no}:${when}`;
    if (one.told === said) continue;
    try {
      await tell({
        noticeKey: `strategy-permission:${one.run_id}:${said}`,
        userId: one.user_id,
        runId: one.run_id,
        name: one.name,
        symbol: one.symbol,
        when,
        endsAt: one.until.toISOString(),
      });
      await sql`UPDATE trade.quant_signal_runs SET permission_told = ${said} WHERE user_id = ${one.user_id} AND run_id = ${one.run_id}`;
    } catch (error) {
      // One that can't be told holds up none of the others. It stays untold and is tried again.
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(logLine({ level: 'warn', msg: 'trade.run_permission_notice.failed', runId: one.run_id, message }));
    }
  }
}
