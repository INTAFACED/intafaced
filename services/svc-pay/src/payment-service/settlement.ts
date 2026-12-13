import { postPayRecipe } from '../ledger-receipt.js';
import { FRESH, type GuardReplay } from '../seams/guards.js';
import { noteAutoTripAccountError } from '../halts/autotrip-log.js';
import { isRailHealthFailureCode } from '../halts/rail-health.js';
import { payoutRailSourceKey, targetKey } from '../halts/store.js';
import type { PayHaltTarget } from '../halts/types.js';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction } from '@intafaced/db';
import { formatAmount, mulBps, parseAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { classifySettlementTx, legacyPostMatchesFrozen } from '../settlement-book.js';
import { merchantKybMoneyGateRefusal } from '../merchant-kyb-money-gate.js';
import { withMoneySpan } from '../tracing.js';
import { affiliateLegAfterPaySettlement, type AffiliatePayFeeLeg } from '../affiliate-accrue.js';
import { fireAffiliatePayout } from '../affiliate-payout.js';
import type { MerchantRecord, PayServiceInternal, SettlementRecord, SettlementRow, SettlementStatus } from '../payment-service.js';
import { hasBookedClearingChargeback } from './chargebacks.js';
import { fundsHeldOf, heldClearingOf } from './funds.js';
import { PayError, appendEvent, lockPayment, publishedDefaultFeeBps, toSettlement, totalsFor, windowBounds } from './internal.js';
import { moveSettlement } from './settlement-status.js';

export async function settleWindow(
  svc: PayServiceInternal,
  input: {
    merchantId: string;
    window: string;
    assetId: string;
    from?: Date;
    to?: Date;
    keyEnv?: 'sandbox';
  },
): Promise<SettlementRecord> {
  if (input.keyEnv === 'sandbox') {
    svc.refuseSandboxLive(
      true,
      postRecipeRequest({
        recipe: 'merchantSettlement',
        input: {
          merchantId: input.merchantId,
          window: input.window,
          assetId: input.assetId,
          gross: '2',
          fee: '1',
        },
      }).request,
    );
  }
  return withMoneySpan(
    'pay.settleWindow',
    { operation: 'settlement', merchantId: input.merchantId, window: input.window, assetId: input.assetId },
    async (span) => {
      const [prior] = await svc.sql<Array<{ status: SettlementStatus }>>`
        SELECT status FROM pay.settlements
         WHERE merchant_id = ${input.merchantId} AND "window" = ${input.window} AND asset_id = ${input.assetId}
      `;
      const rerun: GuardReplay = !prior
        ? FRESH
        : prior.status === 'pending'
          ? { kind: 'recovery', reason: 'window_frozen_not_posted' }
          : { kind: 'replay', reason: 'window_already_frozen' };
      await svc.guards.beforeSettlementRun({
        sql: svc.sql,
        phase: 'prepare',
        merchantId: input.merchantId,
        assetId: input.assetId,
        window: input.window,
        replay: rerun,
      });
      const prepared = await svc.prepareSettlement(input);
      const bounds = windowBounds(input.window, input.from, input.to);
      const withHeld = async (record: SettlementRecord): Promise<SettlementRecord> => {
        const held = await heldClearingOf(svc.sql, record.merchantId, record.assetId, { settlementId: record.id, ...bounds });
        return held.length > 0 ? { ...record, clearingPending: held } : record;
      };
      if (prepared.status !== 'pending') return withHeld(prepared);
      try {
        return await withHeld(await svc.postPendingSettlement(prepared.id, prior ? rerun : FRESH, span));
      } catch (err) {
        if (err instanceof PayError && err.code === 'pay.settlement_desynced') {
          await svc.releasePendingSettlement({
            settlementId: prepared.id,
            reason: 'automatic: the frozen set no longer matches live captured minus refunded',
          });
        }
        throw err;
      }
    },
  );
}

export async function postPendingSettlement(
  svc: PayServiceInternal,
  settlementId: string,
  replay: GuardReplay,
  span?: { setAttribute: (k: string, v: string | number) => void },
): Promise<SettlementRecord> {
  const head = await svc.sql<SettlementRow[]>`
    SELECT id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
      FROM pay.settlements WHERE id = ${settlementId}
  `;
  const current = head[0];
  if (!current) throw new PayError(`Settlement ${settlementId} not found`, 'pay.settlement_not_found');
  if (current.status !== 'pending') return toSettlement(current);
  await svc.guards.beforeSettlementRun({
    sql: svc.sql,
    phase: 'post',
    merchantId: current.merchant_id,
    assetId: current.asset_id,
    window: current.window,
    settlementId: current.id,
    replay,
  });

  let merchantUserId: string | undefined;
  const posted = await transaction(
    svc.sql,
    async (tx) => {
      const rows = await tx<SettlementRow[]>`
        SELECT id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
          FROM pay.settlements WHERE id = ${settlementId} FOR UPDATE
      `;
      const row = rows[0]!;
      if (row.status !== 'pending') return toSettlement(row);

      await svc.beforeSettlementPostMerchantLock?.();
      const merchant = await svc.lockMerchantEligibility(tx, row.merchant_id);
      svc.assertMerchantActive(merchant);
      merchantUserId = merchant.userId;

      const gross = parseAmount(row.gross);
      const fees = parseAmount(row.fees);

      const included = await tx<Array<{ payment_id: string }>>`
        SELECT payment_id FROM pay.payment_events
         WHERE event = 'settlement.included' AND payload->>'settlementId' = ${row.id}
         ORDER BY payment_id
      `;

      const settlementCall: PostRecipeCall = {
        recipe: 'merchantSettlement',
        input: {
          merchantId: row.merchant_id,
          window: row.window,
          assetId: row.asset_id,
          gross: formatAmount(gross),
          fee: formatAmount(fees),
        },
      };
      const settlementPost = postRecipeRequest(settlementCall).request;
      const existing = await svc.ledger.getTxByKey(settlementPost.idempotencyKey);
      if (!existing) {
        let liveGross = 0n;
        let waitingOnRail = false;
        for (const { payment_id } of included) {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${`pay.payment.clearing:${payment_id}`}))`;
          const locked = await lockPayment(tx, payment_id);
          if (locked.status === 'disputed' || (await hasBookedClearingChargeback(svc, tx, payment_id))) continue;
          const totals = await totalsFor(tx, payment_id);
          const net = totals.captured - totals.refunded;
          if (net <= 0n) continue;
          liveGross += net;
          if ((await fundsHeldOf(tx, payment_id)).held) waitingOnRail = true;
        }
        if (liveGross !== gross) {
          throw new PayError(
            `Settlement ${row.id} frozen gross ${formatAmount(gross)} no longer matches live captured−refunded ${formatAmount(liveGross)} — refusing to post`,
            'pay.settlement_desynced',
            {
              settlementId: row.id,
              frozenGross: formatAmount(gross),
              liveGross: formatAmount(liveGross),
            },
          );
        }
        if (waitingOnRail) return toSettlement(row);
      }

      if (await svc.settlementIncludesSandbox(tx, row.id)) svc.refuseSandboxLive(true, settlementPost);
      const bookInput = {
        merchantId: row.merchant_id,
        merchantUserId: merchant.userId,
        assetId: row.asset_id,
      };
      if (!existing) {
        await postPayRecipe(svc.ledger, settlementCall);
      } else {
        const book = await classifySettlementTx(svc.ledger, existing, bookInput);
        if (book === 'proceeds') {
          await postPayRecipe(svc.ledger, settlementCall);
        } else if (book === 'legacy') {
          if (!(await legacyPostMatchesFrozen(svc.ledger, existing, { ...bookInput, gross, fee: fees }))) {
            throw new PayError(
              `Settlement ${row.id} already has a personal-balance post that does not match the frozen window`,
              'pay.settlement_ledger_conflict',
              { settlementId: row.id },
            );
          }
        } else {
          throw new PayError(`Settlement ${row.id} ledger post is not a recognised settlement`, 'pay.settlement_book_unrecognised', {
            settlementId: row.id,
          });
        }
      }

      await moveSettlement(tx, row.id, { to: 'posted' });

      for (const { payment_id } of included) {
        await appendEvent(tx, payment_id, 'settled', {
          settlementId: row.id,
          window: row.window,
          assetId: row.asset_id,
        });
        await tx`
          UPDATE pay.payments SET status = 'settled', updated_at = now()
           WHERE id = ${payment_id} AND status = 'captured'
        `;
      }

      for (const leg of affiliateLegAfterPaySettlement({
        settlementId: row.id,
        merchantUserId: merchant.userId,
        feeAmount: fees,
        feeAsset: row.asset_id,
      })) {
        await tx`
          INSERT INTO pay.affiliate_accruals (fee_event_id, settlement_id, user_id, fee_amount, fee_asset)
          VALUES (${leg.feeEventId}, ${row.id}, ${leg.userId}, ${formatAmount(leg.feeAmount)}::numeric, ${leg.feeAsset})
          ON CONFLICT DO NOTHING
        `;
      }

      span?.setAttribute('intafaced.amount', formatAmount(parseAmount(row.net)));
      span?.setAttribute('intafaced.payments', included.length);
      return toSettlement({ ...row, status: 'posted', payout_method: 'ledger' });
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
  const userId = merchantUserId ?? (await svc.getMerchant(posted.merchantId)).userId;
  await svc.notifyPayAffiliateAccrue(posted, userId);
  return posted;
}

const PayAffiliateAccrualRow = z.object({
  fee_event_id: z.string(),
  settlement_id: z.string(),
  user_id: z.string(),
  fee_amount: z.string(),
  fee_asset: z.string(),
});
type PayAffiliateAccrualRow = z.infer<typeof PayAffiliateAccrualRow>;

const MarkedFeeEventRow = z.object({ fee_event_id: z.string() });

async function deliverPayAffiliateAccrualRow(
  svc: PayServiceInternal,
  row: PayAffiliateAccrualRow,
): Promise<{ delivered: true } | { delivered: false; error: unknown }> {
  const leg: AffiliatePayFeeLeg = {
    feeEventId: row.fee_event_id,
    userId: row.user_id,
    feeAmount: parseAmount(row.fee_amount),
    feeAsset: row.fee_asset,
  };
  try {
    await svc.affiliateAccrue.accruePayFee(leg);
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    try {
      await svc.sql`
        UPDATE pay.affiliate_accruals
           SET attempts = attempts + 1,
               last_attempt_at = now(),
               last_error = ${msg}
         WHERE fee_event_id = ${leg.feeEventId} AND accrued_at IS NULL
      `;
    } catch {
      void 0;
    }
    return { delivered: false, error: err };
  }
  let marked: Array<z.infer<typeof MarkedFeeEventRow>>;
  try {
    marked = MarkedFeeEventRow.array().parse(
      await svc.sql`
        UPDATE pay.affiliate_accruals
           SET accrued_at = GREATEST(now(), created_at),
               attempts = attempts + 1,
               last_attempt_at = now(),
               last_error = NULL
         WHERE fee_event_id = ${leg.feeEventId} AND accrued_at IS NULL
        RETURNING fee_event_id
      `,
    );
  } catch (err) {
    return { delivered: false, error: err };
  }
  if (marked.length > 0) {
    await fireAffiliatePayout(svc.affiliatePayout, [leg]);
  }
  return { delivered: true };
}

export async function notifyPayAffiliateAccrue(svc: PayServiceInternal, posted: SettlementRecord, merchantUserId: string): Promise<void> {
  if (posted.status !== 'posted') return;
  for (const leg of affiliateLegAfterPaySettlement({
    settlementId: posted.id,
    merchantUserId,
    feeAmount: posted.fees,
    feeAsset: posted.assetId,
  })) {
    try {
      const rows = PayAffiliateAccrualRow.array().parse(
        await svc.sql`
          SELECT fee_event_id, settlement_id, user_id, fee_amount::text AS fee_amount, fee_asset
            FROM pay.affiliate_accruals
           WHERE fee_event_id = ${leg.feeEventId} AND accrued_at IS NULL
        `,
      );
      if (rows[0]) {
        await deliverPayAffiliateAccrualRow(svc, rows[0]);
      }
    } catch {
      void 0;
    }
  }
}

export type PayAffiliateAccrualSweepResult = {
  accrued: number;
  handed: string[];
  failures: Array<{ settlementId: string; feeEventId: string; error: string }>;
};

export async function sweepAffiliateAccruals(svc: PayServiceInternal, limit = 100): Promise<PayAffiliateAccrualSweepResult> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new RangeError('sweepAffiliateAccruals limit must be an integer between 1 and 500');
  }
  const owed = PayAffiliateAccrualRow.array().parse(
    await svc.sql`
      SELECT fee_event_id, settlement_id, user_id, fee_amount::text AS fee_amount, fee_asset
        FROM pay.affiliate_accruals
       WHERE accrued_at IS NULL
       ORDER BY created_at ASC, fee_event_id ASC
       LIMIT ${limit}
    `,
  );
  const handed: string[] = [];
  const failures: Array<{ settlementId: string; feeEventId: string; error: string }> = [];
  for (const row of owed) {
    const result = await deliverPayAffiliateAccrualRow(svc, row);
    if (result.delivered) {
      handed.push(row.fee_event_id);
    } else {
      failures.push({
        settlementId: row.settlement_id,
        feeEventId: row.fee_event_id,
        error: result.error instanceof Error ? result.error.message : String(result.error),
      });
    }
  }
  return { accrued: handed.length, handed, failures };
}

export async function prepareSettlement(
  svc: PayServiceInternal,
  input: {
    merchantId: string;
    window: string;
    assetId: string;
    from?: Date;
    to?: Date;
  },
): Promise<SettlementRecord> {
  const { from, to } = windowBounds(input.window, input.from, input.to);
  const merchant = await svc.getMerchant(input.merchantId);
  const feeBps = merchant.pricing.feeBps !== undefined ? merchant.pricing.feeBps : publishedDefaultFeeBps(svc.defaultFeeBps);

  return transaction(
    svc.sql,
    async (tx) => {
      const locked = await tx<Array<{ status: MerchantRecord['status']; kyb_status: MerchantRecord['kybStatus'] }>>`
        SELECT status, kyb_status FROM pay.merchants WHERE id = ${input.merchantId} FOR UPDATE
      `;
      const lockedRow = locked[0];
      if (!lockedRow) {
        throw new PayError(`Merchant ${input.merchantId} not found`, 'pay.merchant_not_found');
      }
      await svc.afterSettlementMerchantLock?.();

      const existing = await tx<SettlementRow[]>`
        SELECT id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
          FROM pay.settlements
         WHERE merchant_id = ${input.merchantId} AND "window" = ${input.window} AND asset_id = ${input.assetId}
      `;
      if (existing[0]) return toSettlement(existing[0]);

      if (lockedRow.status !== 'active') {
        throw new PayError(`Merchant ${input.merchantId} is ${lockedRow.status}`, 'pay.merchant_inactive');
      }
      const kybRefuse = merchantKybMoneyGateRefusal({
        merchantId: input.merchantId,
        status: lockedRow.status,
        kybStatus: lockedRow.kyb_status,
        valueMovement: svc.valueMovement,
      });
      if (kybRefuse) {
        throw new PayError(kybRefuse.message, kybRefuse.code, kybRefuse.detail);
      }

      const candidateIds = await tx<Array<{ id: string }>>`
        SELECT p.id
          FROM pay.payments p
         WHERE p.merchant_id = ${input.merchantId}
           AND p.currency = ${input.assetId}
           AND p.status = 'captured'
           -- Only money in our custody settles: a payment to the business's own wallet or held by the partner never
           -- entered clearing (launch money model, OWNER 226).
           AND p.custody = 'platform'
           AND NOT EXISTS (
             -- Frozen into a settlement that has not been released. A released
             -- inclusion (ops path after desync) is eligible for a later window.
             SELECT 1 FROM pay.payment_events s
              WHERE s.payment_id = p.id AND s.event = 'settlement.included'
                AND NOT EXISTS (
                  SELECT 1 FROM pay.payment_events r
                   WHERE r.payment_id = s.payment_id
                     AND r.event = 'settlement.released'
                     AND r.payload->>'settlementId' = s.payload->>'settlementId'
                )
           )
           AND (
             EXISTS (
               SELECT 1 FROM pay.payment_events c
                WHERE c.payment_id = p.id AND c.event = 'captured' AND c.ts >= ${from} AND c.ts < ${to}
             )
             -- A payment returned by a won dispute or freed by a released window is overdue, so it joins any
             -- window that ends after it came back. Its capture time sits in a window that has already closed.
             -- A payment the rail released after its capture window closed (RC-merchant-10) is overdue the same way.
             OR EXISTS (
               SELECT 1 FROM pay.payment_events c
                WHERE c.payment_id = p.id AND c.event IN ('dispute.restored', 'settlement.released', 'funds.available') AND c.ts < ${to}
             )
           )
           AND NOT EXISTS (
             SELECT 1 FROM pay.payment_events sb
              WHERE sb.payment_id = p.id AND sb.event = 'created' AND sb.payload->>'sandbox' = 'true'
           )
         ORDER BY p.id
      `;

      let gross = 0n;
      let included: string[] = [];
      const includedNet = new Map<string, Amount>();
      let heldGross = 0n;
      const held: string[] = [];
      for (const { id: paymentId } of candidateIds) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`pay.payment.clearing:${paymentId}`}))`;
        const locked = await lockPayment(tx, paymentId);
        if (locked.status !== 'captured') continue;
        const openRefund = await tx<Array<{ refund_id: string }>>`
          SELECT p.payload->>'refundId' AS refund_id
            FROM pay.payment_events p
           WHERE p.payment_id = ${paymentId} AND p.event = 'refund.posted'
             AND NOT EXISTS (
               SELECT 1 FROM pay.payment_events d
                WHERE d.payment_id = p.payment_id
                  AND d.event IN ('refunded', 'refund.reversed')
                  AND d.payload->>'refundId' = p.payload->>'refundId'
             )
           LIMIT 1
        `;
        if (openRefund.length > 0) continue;
        if (await hasBookedClearingChargeback(svc, tx, paymentId)) continue;

        const totals = await totalsFor(tx, paymentId);
        const net = totals.captured - totals.refunded;
        if (net <= 0n) continue;
        includedNet.set(paymentId, net);
        if ((await fundsHeldOf(tx, paymentId)).held) {
          heldGross += net;
          held.push(paymentId);
          continue;
        }
        gross += net;
        included.push(paymentId);
      }
      if (gross <= 0n && heldGross > 0n) {
        gross = heldGross;
        included = held;
      }

      if (gross <= 0n) {
        throw new PayError(
          `Nothing to settle for merchant ${input.merchantId} in ${input.window} (${input.assetId})`,
          'pay.nothing_to_settle',
        );
      }

      const fees = mulBps(gross, feeBps, 'ceil');
      const net = gross - fees;
      if (net <= 0n) {
        throw new PayError(
          `Fee of ${formatAmount(fees)} consumes the whole ${formatAmount(gross)} window — check merchant pricing`,
          'pay.fee_exceeds_gross',
          { gross: formatAmount(gross), fees: formatAmount(fees), feeBps },
        );
      }

      const inserted = await tx<SettlementRow[]>`
        INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status)
        VALUES (
          ${input.merchantId}, ${input.window}, ${input.assetId},
          ${formatAmount(gross)}::numeric, ${formatAmount(fees)}::numeric, ${formatAmount(net)}::numeric, 'pending'
        )
        RETURNING id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
      `;
      const row = inserted[0]!;

      for (const paymentId of included) {
        await appendEvent(tx, paymentId, 'settlement.included', {
          settlementId: row.id,
          window: input.window,
          assetId: input.assetId,
          amount: formatAmount(includedNet.get(paymentId)!),
        });
      }

      return toSettlement(row);
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
}

export async function releasePendingSettlement(
  svc: PayServiceInternal,
  input: {
    settlementId: string;
    reason: string;
  },
): Promise<SettlementRecord> {
  const reason = input.reason?.trim() ?? '';
  if (!reason) {
    throw new PayError('releasePendingSettlement requires a non-empty reason', 'pay.invalid_transition');
  }

  const head = await svc.sql<SettlementRow[]>`
    SELECT id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
      FROM pay.settlements WHERE id = ${input.settlementId}
  `;
  const current = head[0];
  if (!current) throw new PayError(`Settlement ${input.settlementId} not found`, 'pay.settlement_not_found');
  if (current.status === 'failed') return toSettlement(current);
  if (current.status !== 'pending') {
    throw new PayError(
      `Settlement ${current.id} is ${current.status}; only a pending settlement can be released`,
      'pay.settlement_not_pending',
      { settlementId: current.id, status: current.status },
    );
  }

  // Prefer heal by settlement id (not settleWindow — custom window labels need
  // from/to that release does not carry). Ledger re-post is idempotent on
  // settlement:<merchant>:<window>:<asset>; projection catches up. Desync
  // falls through to release, and so does a window still waiting on the rail
  // (RC-merchant-10): an operator's release with a reason frees its payments to
  // a later window, where a held one is still left out, and a released window
  // is never payable (`pay.settlement_released`).
  try {
    const healed = await svc.postPendingSettlement(current.id, { kind: 'recovery', reason: 'window_frozen_not_posted' });
    if (healed.status !== 'pending') return healed;
  } catch (err) {
    if (!(err instanceof PayError) || err.code !== 'pay.settlement_desynced') {
      throw err;
    }
  }

  return transaction(
    svc.sql,
    async (tx) => {
      const rows = await tx<SettlementRow[]>`
        SELECT id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
          FROM pay.settlements WHERE id = ${input.settlementId} FOR UPDATE
      `;
      const row = rows[0];
      if (!row) throw new PayError(`Settlement ${input.settlementId} not found`, 'pay.settlement_not_found');
      if (row.status === 'failed') return toSettlement(row);
      if (row.status !== 'pending') {
        return toSettlement(row);
      }

      const included = await tx<Array<{ payment_id: string }>>`
        SELECT payment_id FROM pay.payment_events
         WHERE event = 'settlement.included' AND payload->>'settlementId' = ${row.id}
         ORDER BY payment_id
      `;

      for (const { payment_id } of included) {
        await appendEvent(tx, payment_id, 'settlement.released', {
          settlementId: row.id,
          window: row.window,
          assetId: row.asset_id,
          reason,
        });
      }

      await moveSettlement(tx, row.id, { to: 'failed', failureCode: 'pay.settlement_released' });

      return toSettlement({ ...row, status: 'failed' });
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
}

export async function accountRailOutcome(
  svc: PayServiceInternal,
  input: {
    kind: 'failure' | 'success' | 'throw';
    target: PayHaltTarget;
    railId: string;
    failureCode?: string | null;
    eventKey?: string;
    connection?: Sql;
  },
): Promise<void> {
  if (!svc.haltStore) return;
  if (input.target.level !== 'merchant' && input.target.level !== 'user') return;
  const sourceKey = payoutRailSourceKey(input.railId);
  try {
    if (input.kind === 'success') {
      await svc.haltStore.recordSuccess('payout', input.target, sourceKey, input.connection);
      return;
    }
    if (input.kind === 'failure' && !isRailHealthFailureCode(input.failureCode)) return;
    await svc.haltStore.recordFailure('payout', input.target, sourceKey, input.connection, input.eventKey);
  } catch (error) {
    noteAutoTripAccountError({
      op: input.kind === 'success' ? 'recordSuccess' : 'recordFailure',
      scope: 'payout',
      target: targetKey(input.target),
      sourceKey,
      name: error instanceof Error ? error.name : 'unknown',
    });
  }
}
