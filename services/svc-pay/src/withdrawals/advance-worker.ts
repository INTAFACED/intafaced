import type { Sql } from 'postgres';
import type { UserMoneyService, WithdrawalRecord } from '../user-money-service.js';
import { WITHDRAWAL_CANCELED_CODE } from './status.js';

type WithdrawAdvanceErrorCode = 'pay.withdraw_advance_interval_unset' | 'pay.withdraw_advance_batch_limit_unset';

export type WithdrawAdvanceConfig =
  | { readonly mode: 'off'; readonly blocker: WithdrawAdvanceErrorCode; readonly message: string }
  | { readonly mode: 'on'; readonly intervalMs: number; readonly batchLimit: number };

function published(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isSafeInteger(value) && value >= 1;
}

export function resolveWithdrawAdvanceConfig(input: { intervalMs?: number | null; batchLimit?: number | null }): WithdrawAdvanceConfig {
  if (!published(input.intervalMs)) {
    return {
      mode: 'off',
      blocker: 'pay.withdraw_advance_interval_unset',
      message: 'PAY_WITHDRAW_ADVANCE_INTERVAL_MS is not set; sends out of the platform are dispatched in the request',
    };
  }
  if (!published(input.batchLimit)) {
    return {
      mode: 'off',
      blocker: 'pay.withdraw_advance_batch_limit_unset',
      message: 'PAY_WITHDRAW_ADVANCE_BATCH_LIMIT is not set; the withdrawal advance worker does not pick a batch size',
    };
  }
  return { mode: 'on', intervalMs: input.intervalMs, batchLimit: input.batchLimit };
}

export interface WithdrawAdvanceCursor {
  readonly createdAt: string;
  readonly id: string;
}

export async function listHeldSends(
  sql: Sql,
  limit: number,
  after: WithdrawAdvanceCursor | null = null,
  heldForMs = 0,
): Promise<Array<{ withdrawalId: string; cursor: WithdrawAdvanceCursor }>> {
  const afterAt = after?.createdAt ?? '-infinity';
  const afterId = after?.id ?? '00000000-0000-0000-0000-000000000000';
  const rows = await sql<Array<{ id: string; created_at: string }>>`
    SELECT w.id::text AS id, w.created_at::text AS created_at
      FROM pay.withdrawals w
     WHERE w.status = 'held'
       AND w.network_id IS NOT NULL
       AND w.dispatch_journaled = true
       AND w.updated_at <= now() - make_interval(secs => ${heldForMs / 1000}::float8)
       AND w.failure_code IS DISTINCT FROM ${WITHDRAWAL_CANCELED_CODE}
       AND (w.created_at, w.id) > (${afterAt}::text::timestamptz, ${afterId}::text::uuid)
     ORDER BY w.created_at, w.id
     LIMIT ${limit}
  `;
  return rows.map((row) => ({ withdrawalId: row.id, cursor: { createdAt: row.created_at, id: row.id } }));
}

export interface WithdrawAdvanceReport {
  readonly examined: number;
  readonly settled: number;
  readonly reversed: number;
  readonly waiting: number;
  readonly failed: ReadonlyArray<{ withdrawalId: string; code: string }>;
  readonly nextCursor: WithdrawAdvanceCursor | null;
}

export async function runWithdrawAdvancePass(
  sql: Sql,
  money: Pick<UserMoneyService, 'advanceWithdrawal'>,
  input: { batchLimit: number; after?: WithdrawAdvanceCursor | null; heldForMs?: number },
): Promise<WithdrawAdvanceReport> {
  const rows = await listHeldSends(sql, input.batchLimit, input.after ?? null, input.heldForMs ?? 0);
  let settled = 0;
  let reversed = 0;
  let waiting = 0;
  const failed: Array<{ withdrawalId: string; code: string }> = [];
  for (const { withdrawalId } of rows) {
    try {
      const record: WithdrawalRecord = await money.advanceWithdrawal(withdrawalId);
      if (record.status === 'sent') settled += 1;
      else waiting += 1;
    } catch (err) {
      const code = typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : 'pay.failed';
      if (code === 'pay.rail_failed') reversed += 1;
      else if (code === 'pay.rail_outcome_unknown') waiting += 1;
      else failed.push({ withdrawalId, code });
    }
  }
  const last = rows[rows.length - 1];
  return {
    examined: rows.length,
    settled,
    reversed,
    waiting,
    failed,
    nextCursor: rows.length >= input.batchLimit && last ? last.cursor : null,
  };
}

export interface WithdrawAdvanceLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export function startWithdrawAdvanceWorker(
  sql: Sql,
  money: Pick<UserMoneyService, 'advanceWithdrawal'>,
  config: WithdrawAdvanceConfig,
  log: WithdrawAdvanceLog,
): { stop(): void } | null {
  if (config.mode === 'off') {
    log.warn({ code: config.blocker }, `withdrawal advance worker off: ${config.message}`);
    return null;
  }
  let running = false;
  let cursor: WithdrawAdvanceCursor | null = null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void runWithdrawAdvancePass(sql, money, { batchLimit: config.batchLimit, after: cursor, heldForMs: config.intervalMs })
      .then((report) => {
        cursor = report.nextCursor;
        if (report.settled > 0 || report.reversed > 0) log.info(report, 'withdrawal advance pass');
        if (report.failed.length > 0) log.warn({ failed: report.failed }, 'withdrawal advance left withdrawals failed; retry next tick');
      })
      .catch((err) => log.warn({ err }, 'withdrawal advance pass failed'))
      .finally(() => {
        running = false;
      });
  }, config.intervalMs);
  timer.unref?.();
  log.info({ intervalMs: config.intervalMs, batchLimit: config.batchLimit }, 'withdrawal advance worker started');
  return { stop: () => clearInterval(timer) };
}
