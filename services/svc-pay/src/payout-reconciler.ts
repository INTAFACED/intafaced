import type { Sql } from 'postgres';
import type { PayService } from './payment-service.js';

export type PayoutReconcilerErrorCode = 'pay.payout_reconcile_interval_unset' | 'pay.payout_reconcile_batch_limit_unset';

export class PayoutReconcilerError extends Error {
  constructor(
    message: string,
    readonly code: PayoutReconcilerErrorCode,
  ) {
    super(message);
    this.name = 'PayoutReconcilerError';
  }
}

export function publishedPayoutReconcileIntervalMs(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isSafeInteger(value) || value < 1) {
    throw new PayoutReconcilerError(
      'PAY_PAYOUT_RECONCILE_INTERVAL_MS is not set; dispatched payouts stay held until the owner publishes an interval',
      'pay.payout_reconcile_interval_unset',
    );
  }
  return value;
}

export function publishedPayoutReconcileBatchLimit(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isSafeInteger(value) || value < 1) {
    throw new PayoutReconcilerError(
      'PAY_PAYOUT_RECONCILE_BATCH_LIMIT is not set; the payout reconciler does not pick a batch size',
      'pay.payout_reconcile_batch_limit_unset',
    );
  }
  return value;
}

export type PayoutReconcilerConfig =
  | { readonly mode: 'off'; readonly blocker: PayoutReconcilerErrorCode; readonly message: string }
  | { readonly mode: 'on'; readonly intervalMs: number; readonly batchLimit: number };

export function resolvePayoutReconcilerConfig(input: { intervalMs?: number | null; batchLimit?: number | null }): PayoutReconcilerConfig {
  try {
    const intervalMs = publishedPayoutReconcileIntervalMs(input.intervalMs);
    const batchLimit = publishedPayoutReconcileBatchLimit(input.batchLimit);
    return { mode: 'on', intervalMs, batchLimit };
  } catch (err) {
    if (err instanceof PayoutReconcilerError) return { mode: 'off', blocker: err.code, message: err.message };
    throw err;
  }
}

export interface PayoutReconcileReport {
  readonly examined: number;
  readonly paidOut: number;
  readonly reversed: number;
  readonly stillUnknown: number;
  readonly failed: ReadonlyArray<{ settlementId: string; code: string }>;
  readonly nextCursor: PayoutReconcileCursor | null;
}

export interface PayoutReconcileCursor {
  readonly admittedAt: string;
  readonly id: string;
}

async function listDispatchedPayouts(
  sql: Sql,
  limit: number,
  after: PayoutReconcileCursor | null = null,
): Promise<Array<{ settlementId: string; cursor: PayoutReconcileCursor }>> {
  const afterAt = after?.admittedAt ?? '-infinity';
  const afterId = after?.id ?? '00000000-0000-0000-0000-000000000000';
  const rows = await sql<Array<{ settlement_id: string; admitted_at: string; id: string }>>`
    SELECT a.settlement_id, a.admitted_at::text AS admitted_at, a.id::text AS id
      FROM pay.payout_admissions a
      JOIN pay.settlements s ON s.id = a.settlement_id AND s.payout_attempts = a.attempt
     WHERE s.status <> 'paid_out'
       AND (a.admitted_at, a.id) > (${afterAt}::text::timestamptz, ${afterId}::text::uuid)
       AND EXISTS (SELECT 1 FROM pay.payout_outcomes o WHERE o.admission_id = a.id AND o.kind = 'dispatched')
       AND NOT EXISTS (SELECT 1 FROM pay.payout_outcomes o WHERE o.admission_id = a.id AND o.kind IN ('settled', 'reversed'))
     ORDER BY a.admitted_at, a.id
     LIMIT ${limit}
  `;
  return rows.map((row) => ({ settlementId: row.settlement_id, cursor: { admittedAt: row.admitted_at, id: row.id } }));
}

export async function runPayoutReconcilePass(
  sql: Sql,
  pay: Pick<PayService, 'reconcileDispatchedPayout'>,
  input: { batchLimit: number | null | undefined; after?: PayoutReconcileCursor | null },
): Promise<PayoutReconcileReport> {
  const limit = publishedPayoutReconcileBatchLimit(input.batchLimit);
  const rows = await listDispatchedPayouts(sql, limit, input.after ?? null);
  let paidOut = 0;
  let reversed = 0;
  let stillUnknown = 0;
  const failed: Array<{ settlementId: string; code: string }> = [];
  for (const { settlementId } of rows) {
    try {
      const settlement = await pay.reconcileDispatchedPayout(settlementId);
      if (settlement.status === 'paid_out') paidOut += 1;
      else if (settlement.status === 'failed') reversed += 1;
    } catch (err) {
      const code = typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : 'pay.failed';
      if (code === 'pay.rail_outcome_unknown') stillUnknown += 1;
      else failed.push({ settlementId, code });
    }
  }
  const last = rows[rows.length - 1];
  return {
    examined: rows.length,
    paidOut,
    reversed,
    stillUnknown,
    failed,
    nextCursor: rows.length >= limit && last ? last.cursor : null,
  };
}

export interface PayoutReconcilerLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export function startPayoutReconciler(
  sql: Sql,
  pay: Pick<PayService, 'reconcileDispatchedPayout'>,
  config: { intervalMs?: number | null; batchLimit?: number | null },
  log: PayoutReconcilerLog,
): { stop(): void } | null {
  const resolved = resolvePayoutReconcilerConfig(config);
  if (resolved.mode === 'off') {
    log.warn({ code: resolved.blocker }, `payout reconciler off: ${resolved.message}`);
    return null;
  }
  let running = false;
  let cursor: PayoutReconcileCursor | null = null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void runPayoutReconcilePass(sql, pay, { batchLimit: resolved.batchLimit, after: cursor })
      .then((report) => {
        cursor = report.nextCursor;
        if (report.examined > 0) log.info(report, 'payout reconcile pass');
        if (report.failed.length > 0) log.warn({ failed: report.failed }, 'payout reconcile left settlements failed; retry next tick');
      })
      .catch((err) => log.warn({ err }, 'payout reconcile pass failed'))
      .finally(() => {
        running = false;
      });
  }, resolved.intervalMs);
  timer.unref?.();
  log.info({ intervalMs: resolved.intervalMs, batchLimit: resolved.batchLimit }, 'payout reconciler started');
  return { stop: () => clearInterval(timer) };
}
