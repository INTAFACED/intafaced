import { z } from 'zod';
import { parseAmount } from '@intafaced/ledger-client';
import type { TradeServiceInternal } from '../trade-service.js';

const OwedRow = z.object({ fee_event_id: z.string(), user_id: z.string(), fee_amount: z.string(), fee_asset: z.string() });
type OwedRow = z.infer<typeof OwedRow>;
type Deps = Pick<TradeServiceInternal, 'sql' | 'affiliateAccrue' | 'affiliatePayout'>;

export interface AffiliateAccrualSweepResult {
  readonly handed: readonly string[];
  readonly failures: ReadonlyArray<{ readonly feeEventId: string; readonly error: string }>;
}

export async function deliverFillAccruals(svc: Deps, fillId: string): Promise<void> {
  try {
    const owed = OwedRow.array().parse(
      await svc.sql`
        SELECT fee_event_id, user_id::text AS user_id, fee_amount::text AS fee_amount, fee_asset
          FROM trade.affiliate_accruals
         WHERE fee_event_id IN (${`${fillId}:maker`}, ${`${fillId}:taker`}) AND accrued_at IS NULL
      `,
    );
    for (const row of owed) await deliver(svc, row);
  } catch {}
}

export async function sweepAffiliateAccruals(svc: Deps, limit = 100): Promise<AffiliateAccrualSweepResult> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new RangeError('sweepAffiliateAccruals limit must be an integer between 1 and 500');
  }
  const owed = OwedRow.array().parse(
    await svc.sql`
      SELECT fee_event_id, user_id::text AS user_id, fee_amount::text AS fee_amount, fee_asset
        FROM trade.affiliate_accruals
       WHERE accrued_at IS NULL
       ORDER BY last_attempt_at ASC NULLS FIRST, created_at ASC
       LIMIT ${limit}
    `,
  );
  const handed: string[] = [];
  const failures: Array<{ feeEventId: string; error: string }> = [];
  for (const row of owed) {
    const error = await deliver(svc, row);
    if (error === null) handed.push(row.fee_event_id);
    else failures.push({ feeEventId: row.fee_event_id, error });
  }
  return { handed, failures };
}

async function deliver(svc: Deps, row: OwedRow): Promise<string | null> {
  const feeEventId = row.fee_event_id;
  try {
    await svc.affiliateAccrue.accrueTradeFee({
      feeEventId,
      userId: row.user_id,
      feeAmount: parseAmount(row.fee_amount),
      feeAsset: row.fee_asset,
    });
  } catch (err) {
    const error = messageOf(err).slice(0, 500);
    await svc.sql`
      UPDATE trade.affiliate_accruals
         SET attempts = attempts + 1, last_attempt_at = now(), last_error = ${error}
       WHERE fee_event_id = ${feeEventId} AND accrued_at IS NULL
    `;
    return error;
  }
  const marked = await svc.sql`
    UPDATE trade.affiliate_accruals
       SET accrued_at = GREATEST(now(), created_at), attempts = attempts + 1, last_attempt_at = now(), last_error = NULL
     WHERE fee_event_id = ${feeEventId} AND accrued_at IS NULL
    RETURNING fee_event_id
  `;
  if (marked.length > 0) {
    await svc.affiliatePayout.payoutTradeFee(feeEventId).catch(() => undefined);
  }
  return null;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
