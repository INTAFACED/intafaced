import type { Queryable } from '@intafaced/db';
import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { ControlRefusal } from './errors.js';

/**
 * External: The payload an approval is bound to. Amount, asset, rail and destination are
 * all in it: change any one and the hash differs, so the approval no longer
 * matches and is voided. Destination text is compared case-insensitively
 * (an EVM address's checksum casing is not a different destination).
 */
export interface PayoutPayload {
  readonly merchantId: string;
  readonly settlementId: string;
  readonly assetCode: string;
  readonly amount: Amount;
  readonly railId: string;
  readonly destination: { readonly kind: string; readonly ref: string };
}

export function payoutPayloadHash(p: PayoutPayload): string {
  const canonical = JSON.stringify([
    'payout.approval.v1',
    p.merchantId.toLowerCase(),
    p.settlementId.toLowerCase(),
    p.assetCode,
    formatAmount(p.amount),
    p.railId,
    p.destination.kind.trim().toLowerCase(),
    p.destination.ref.trim().toLowerCase(),
  ]);
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

/**
 * External: An approval row's own columns: what the checker was shown and what the daily limit counts. The hash is what
 * a payout is matched on. Both must describe the same payout.
 */
export interface PayoutApprovalBinding {
  readonly merchant_id: string;
  readonly settlement_id: string;
  readonly asset_code: string;
  readonly amount: string;
  readonly rail_id: string;
  readonly destination_kind: string;
  readonly destination_ref: string;
  readonly payload_hash: string;
}

/**
 * External: True only when the row's amount, asset, rail and destination hash to the payload hash it carries. A row
 * whose amount says A while its hash binds B is never decided or consumed: the checker would approve one amount and the
 * payout would move another.
 */
export function approvalBindsItsColumns(row: PayoutApprovalBinding): boolean {
  let amount: Amount;
  try {
    amount = parseAmount(String(row.amount));
  } catch {
    return false;
  }
  return (
    payoutPayloadHash({
      merchantId: row.merchant_id,
      settlementId: row.settlement_id,
      assetCode: row.asset_code,
      amount,
      railId: row.rail_id,
      destination: { kind: row.destination_kind, ref: row.destination_ref },
    }) === row.payload_hash
  );
}

export async function requirePayoutApproval(tx: Sql, pool: Sql, payload: PayoutPayload, attempt: number, now: Date): Promise<void> {
  const hash = payoutPayloadHash(payload);
  const found = await tx<Array<PayoutApprovalBinding & { id: string; status: string; consumed_attempt: number | null; expires_at: Date }>>`
    SELECT id, status, consumed_attempt, expires_at, merchant_id, settlement_id, asset_code, amount::text AS amount, rail_id,
           destination_kind, destination_ref, payload_hash
      FROM pay.control_payout_approvals
     WHERE merchant_id = ${payload.merchantId} AND settlement_id = ${payload.settlementId} AND payload_hash = ${hash}
       AND status IN ('approved', 'consumed')
     ORDER BY seq DESC
       FOR UPDATE
  `;
  const rows = found.filter(approvalBindsItsColumns);
  if (rows.some((r) => r.status === 'consumed' && r.consumed_attempt === attempt)) return;
  const usable = rows.find((r) => r.status === 'approved' && r.expires_at.getTime() > now.getTime());
  if (usable) {
    await tx`
      UPDATE pay.control_payout_approvals SET status = 'consumed', consumed_attempt = ${attempt}
       WHERE id = ${usable.id} AND status = 'approved'
    `;
    await tx`
      INSERT INTO pay.control_audit (scope, scope_id, merchant_id, kind, outcome, actor_id, reason, after)
      VALUES ('approval', ${usable.id}, ${payload.merchantId}, 'payout.approval_consumed', 'consumed', 'system:payout_guard',
              ${`consumed by payout attempt ${attempt}`}, ${tx.json({ settlementId: payload.settlementId, attempt })})
    `;
    return;
  }
  const refusal = new ControlRefusal('pay.approval_required');
  refusal.afterRollback = () => voidStaleApprovalsBounded(pool, payload, hash);
  throw refusal;
}

async function voidStaleApprovalsBounded(pool: Sql, payload: PayoutPayload, currentHash: string): Promise<void> {
  try {
    await pool.begin(async (t) => {
      await t`SET LOCAL lock_timeout = '2s'`;
      await voidStaleApprovals(t, payload, currentHash);
    });
  } catch {}
}

export async function voidStaleApprovals(pool: Queryable, payload: PayoutPayload, currentHash: string): Promise<string[]> {
  const voided = await pool<Array<{ id: string }>>`
    UPDATE pay.control_payout_approvals
       SET status = 'voided', void_reason = 'amount, rail or destination changed after the request', decided_at = now()
     WHERE merchant_id = ${payload.merchantId} AND settlement_id = ${payload.settlementId}
       AND payload_hash <> ${currentHash} AND status IN ('pending', 'approved')
    RETURNING id
  `;
  for (const row of voided) {
    await pool`
      INSERT INTO pay.control_audit (scope, scope_id, merchant_id, kind, outcome, actor_id, reason, after)
      VALUES ('approval', ${row.id}, ${payload.merchantId}, 'payout.approval_voided', 'voided', 'system:payout_guard',
              'amount, rail or destination changed after the request', ${pool.json({ settlementId: payload.settlementId, currentHash })})
    `;
  }
  return voided.map((r) => r.id);
}
