import { z } from 'zod';
import { postPayRecipe } from '../ledger-receipt.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { canonicalIdentityOperationIntent } from '@intafaced/contracts/operation-identity-client';
import { FRESH } from '../seams/guards.js';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import {
  formatAmount,
  LedgerError,
  merchantClearing,
  merchantProceeds,
  railBoundary,
  userAvailable,
  type Amount,
  type LedgerTx,
} from '@intafaced/ledger-client';
import { refundAdmissionBusinessId, withPaymentAdmission } from '../payment-admission.js';
import { PayoutAdmissionError, stable } from '../payout-admission.js';
import { classifySettlementTx, readSettlementBook, settlementIdempotencyKey } from '../settlement-book.js';
import { type RailResult } from '../rails/rail-adapter.js';
import { assertRailMayMoveValue } from '../rails/posture.js';
import { withMoneySpan, withRailSpan } from '../tracing.js';
import type { PayServiceInternal, PaymentRow, PaymentView } from '../payment-service.js';
import { recordRefundReturnedIntoDispute, refuseRefundWhileDisputed } from './refund-dispute-gate.js';
import {
  PayError,
  appendEvent,
  countEvents,
  lockPayment,
  movePayment,
  railPayload,
  readPayment,
  refuseUnusableRail,
  totalsFor,
} from './internal.js';

export async function refund(
  svc: PayServiceInternal,
  paymentId: string,
  amount: Amount,
  options: {
    refundId?: string;
    keyEnv?: 'sandbox';
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
  } = {},
): Promise<PaymentView> {
  return withMoneySpan('pay.refund', { operation: 'refund', paymentId, amount: formatAmount(amount) }, async () =>
    svc.refundInner(paymentId, amount, options),
  );
}

const inlineSchema1 = z.object({ amount: z.string().nullable() });

export async function refundInner(
  svc: PayServiceInternal,
  paymentId: string,
  amount: Amount,
  options: {
    refundId?: string;
    keyEnv?: 'sandbox';
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
  },
): Promise<PaymentView> {
  if (amount <= 0n) throw new PayError('Refund amount must be positive', 'pay.invalid_amount');
  if (options.refundId !== undefined && options.refundId.trim().length === 0) {
    throw new PayError('Refund id must not be blank', 'pay.invalid_refund_id');
  }

  const runPhase1 = async ({
    tx,
    admitted,
    original,
    originalCapturedTxHashes,
  }: {
    tx: Queryable;
    admitted: boolean;
    original?: PaymentRow;
    originalCapturedTxHashes?: readonly string[];
  }) => {
    const peek = await readPayment(tx, paymentId);
    const completed =
      options.refundId !== undefined &&
      (
        await tx`
            SELECT 1 FROM pay.payment_events
             WHERE payment_id = ${peek.id} AND event = 'refunded' AND payload->>'refundId' = ${options.refundId}
             LIMIT 1
          `
      ).length > 0;
    await svc.guards.beforeRefund({
      tx,
      paymentId: peek.id,
      merchantId: peek.merchant_id,
      assetId: peek.currency,
      amount,
      refundId: options.refundId,
      replay: completed ? { kind: 'replay', reason: 'refund_already_completed' } : FRESH,
    });
    const row = await lockPayment(tx, paymentId);
    if ((row.custody ?? 'platform') !== 'platform') {
      throw new PayError(
        'This payment was paid to the business’s own wallet or the partner, so a refund is sent from there. Nothing was moved.',
        'pay.payment_not_in_our_custody',
      );
    }
    if (
      admitted &&
      original &&
      (row.currency !== original.currency || row.rail_adapter !== original.rail_adapter || row.rail_ref !== original.rail_ref)
    ) {
      throw new PayError('Refund payload changed after admission', 'pay.identity_admission_conflict');
    }

    if (options.refundId !== undefined) {
      const alreadyDone = await tx<Array<{ amount: string | null }>>`
          SELECT payload->>'amount' AS amount
            FROM pay.payment_events
           WHERE payment_id = ${row.id}
             AND event = 'refunded'
             AND payload->>'refundId' = ${options.refundId}
           LIMIT 1
        `;
      if (alreadyDone[0]) {
        const prior = alreadyDone[0].amount;
        if (prior !== null && prior !== formatAmount(amount)) {
          throw new PayError(
            `Refund id ${options.refundId} already completed for ${prior}; requested ${formatAmount(amount)} — use a new refundId for a different amount`,
            'pay.refund_id_conflict',
            {
              refundId: options.refundId,
              paymentId: row.id,
              completedAmount: prior,
              requested: formatAmount(amount),
            },
          );
        }
        return { replay: true as const, view: await svc.view(tx, row) };
      }
    }

    if (row.status !== 'captured' && row.status !== 'settled') {
      throw new PayError(`Payment ${row.id} has nothing captured (status ${row.status}) — refund refused`, 'pay.nothing_captured', {
        paymentId: row.id,
        status: row.status,
      });
    }

    if (row.status === 'captured') {
      const pendingSettlement = await tx<Array<{ settlement_id: string }>>`
          SELECT e.payload->>'settlementId' AS settlement_id
            FROM pay.payment_events e
            JOIN pay.settlements s ON s.id = (e.payload->>'settlementId')::uuid
           WHERE e.payment_id = ${row.id}
             AND e.event = 'settlement.included'
             AND s.status = 'pending'
           LIMIT 1
        `;
      if (pendingSettlement[0]) {
        throw new PayError(
          `Payment ${row.id} is frozen in pending settlement ${pendingSettlement[0].settlement_id} — wait for the window to post, then refund from the merchant balance`,
          'pay.settlement_in_flight',
          { settlementId: pendingSettlement[0].settlement_id, paymentId: row.id },
        );
      }
    }

    const totals = await totalsFor(tx, row.id);
    if (totals.captured <= 0n) {
      throw new PayError(`Payment ${row.id} has nothing captured — refund refused`, 'pay.nothing_captured', { paymentId: row.id });
    }

    if (options.refundId !== undefined) {
      const spent = await tx<Array<{ n: string }>>`
          SELECT COUNT(*)::text AS n
            FROM pay.payment_events
           WHERE payment_id = ${row.id}
             AND event = 'refund.reversed'
             AND payload->>'refundId' = ${options.refundId}
        `;
      if (Number.parseInt(spent[0]?.n ?? '0', 10) > 0) {
        throw new PayError(
          `Refund id ${options.refundId} was already used and reversed — supply a new refundId for a genuine re-attempt`,
          'pay.refund_id_spent',
          { refundId: options.refundId, paymentId: row.id },
        );
      }
    }

    const refundable = totals.captured - totals.refunded;
    if (amount > refundable) {
      throw new PayError(
        `Refundable balance is ${formatAmount(refundable)}, requested ${formatAmount(amount)}`,
        'pay.refund_exceeds_captured',
        { refundable: formatAmount(refundable), requested: formatAmount(amount) },
      );
    }

    const inFlight = await tx<Array<{ refund_id: string; amount: string | null; source: string | null }>>`
        SELECT p.payload->>'refundId' AS refund_id, p.payload->>'amount' AS amount, p.payload->>'source' AS source
          FROM pay.payment_events p
         WHERE p.payment_id = ${row.id} AND p.event = 'refund.posted'
           AND NOT EXISTS (
             SELECT 1 FROM pay.payment_events d
              WHERE d.payment_id = p.payment_id
                AND d.event IN ('refunded', 'refund.reversed')
                AND d.payload->>'refundId' = p.payload->>'refundId'
           )
      `;
    if (inFlight.length > 0) {
      const pending = inFlight[0]!;
      const resumable =
        options.refundId !== undefined &&
        inFlight.length === 1 &&
        pending.refund_id === options.refundId &&
        svc.rails.require(row.rail_adapter, 'refund').refundIsIdempotentByRefundId === true;
      if (!resumable) {
        throw new PayError(
          `Refund ${pending.refund_id} is already in flight — reconcile it against the rail before refunding again`,
          'pay.refund_in_flight',
          { refundId: pending.refund_id },
        );
      }
      if (pending.amount !== formatAmount(amount)) {
        throw new PayError(
          `Refund id ${pending.refund_id} is in flight for ${pending.amount}; requested ${formatAmount(amount)} — use a new refundId for a different amount`,
          'pay.refund_id_conflict',
          { refundId: pending.refund_id, paymentId: row.id, inFlightAmount: pending.amount, requested: formatAmount(amount) },
        );
      }
      const resumedMerchant = await svc.getMerchant(row.merchant_id);
      const resumedSource = pending.source === 'settled' ? ('settled' as const) : ('clearing' as const);
      const resumedCapturedTxHashes = await readCapturedTxHashes(tx, row.id);
      if (admitted && stable(resumedCapturedTxHashes ?? null) !== stable(originalCapturedTxHashes ?? null)) {
        throw new PayError('Refund destination changed after admission', 'pay.identity_admission_conflict');
      }
      return {
        replay: false as const,
        resumed: true as const,
        row,
        refundId: pending.refund_id,
        source: resumedSource,
        settledPot:
          resumedSource === 'settled' ? await svc.settledPotForPayment(tx, row.id, resumedMerchant.userId) : ('proceeds' as const),
        merchant: resumedMerchant,
        captured: totals.captured,
        refunded: totals.refunded,
        capturedTxHashes: resumedCapturedTxHashes,
      };
    }

    await refuseRefundWhileDisputed(tx, svc.disputeCases, row.id);

    const refundRail = svc.rails.require(row.rail_adapter, 'refund');
    assertRailMayMoveValue(refundRail, 'refund', svc.valueMovement);
    refuseUnusableRail(refundRail, svc.now());

    const sequence = await countEvents(tx, row.id, 'refund.posted');
    const refundId = options.refundId ?? `${row.id}:${sequence + 1}`;
    const merchant = await svc.getMerchant(row.merchant_id);
    let source = row.status === 'settled' ? ('settled' as const) : ('clearing' as const);
    let settledPot: 'proceeds' | 'user' = source === 'settled' ? await svc.settledPotForPayment(tx, row.id, merchant.userId) : 'proceeds';
    const refundCall = (from: 'clearing' | 'settled', pot: 'proceeds' | 'user') => ({
      recipe: 'paymentRefund' as const,
      input: {
        refundId,
        paymentId: row.id,
        merchantId: row.merchant_id,
        merchantUserId: merchant.userId,
        assetId: row.currency,
        amount: formatAmount(amount),
        rail: row.rail_adapter,
        source: from,
        ...(from === 'settled' && pot === 'user' ? { settledPot: 'user' as const } : {}),
      },
    });

    let posted: LedgerTx;
    const call = refundCall(source, settledPot);
    const expectedRequest = postRecipeRequest(call).request;
    svc.refuseSandboxLive(options.keyEnv === 'sandbox' || (await svc.paymentIsSandbox(tx, row.id)), expectedRequest);
    try {
      posted = await postPayRecipe(svc.ledger, call);
    } catch (error) {
      const recovered = await svc.recoverBookedRefund(error, {
        key: expectedRequest.idempotencyKey,
        paymentId: row.id,
        refundId,
        merchantId: row.merchant_id,
        merchantUserId: merchant.userId,
        assetId: row.currency,
        rail: row.rail_adapter,
        amount,
      });
      if (!recovered) throw error;
      posted = recovered.tx;
      source = recovered.source;
      settledPot = recovered.settledPot;
    }

    await appendEvent(tx, row.id, 'refund.posted', {
      refundId,
      amount: formatAmount(amount),
      source,
      ledgerTxId: posted.id,
    });

    const freshCapturedTxHashes = await readCapturedTxHashes(tx, row.id);
    if (admitted && stable(freshCapturedTxHashes ?? null) !== stable(originalCapturedTxHashes ?? null)) {
      throw new PayError('Refund destination changed after admission', 'pay.identity_admission_conflict');
    }

    return {
      replay: false as const,
      resumed: false as const,
      row,
      refundId,
      source,
      settledPot,
      merchant,
      captured: totals.captured,
      refunded: totals.refunded,
      capturedTxHashes: freshCapturedTxHashes,
    };
  };

  const prepared = await (async () => {
    if (!svc.identityOperationAdmission) {
      return transaction(svc.sql, (tx) => runPhase1({ tx, admitted: false }), { isolation: 'read committed', maxAttempts: 5 });
    }
    const explicitRefundId = options.refundId;
    if (explicitRefundId === undefined) {
      throw new PayError('An explicit refundId business key is required for admitted payment refunds', 'pay.refund_id_required');
    }
    const original = await readPayment(svc.sql, paymentId);
    if ((original.custody ?? 'platform') !== 'platform') {
      throw new PayError(
        'This payment was paid to the business’s own wallet or the partner, so a refund is sent from there. Nothing was moved.',
        'pay.payment_not_in_our_custody',
      );
    }
    const originalCapturedTxHashes = await readCapturedTxHashes(svc.sql, original.id);
    const refundPayload = {
      paymentId: original.id.toLowerCase(),
      merchantId: original.merchant_id.toLowerCase(),
      refundId: explicitRefundId,
      amount: formatAmount(amount),
      assetId: original.currency,
      railAdapter: original.rail_adapter,
      railRef: original.rail_ref,
      capturedTxHashes: originalCapturedTxHashes ?? null,
      ...(options.keyEnv === 'sandbox' ? { sandbox: true } : {}),
    };
    const CompletedRefundRow = inlineSchema1;
    try {
      return await withPaymentAdmission(
        svc.sql,
        svc.identityOperationAdmission,
        {
          paymentId: original.id,
          merchantId: original.merchant_id,
          kind: 'payment.refund',
          businessId: refundAdmissionBusinessId(original.id, explicitRefundId),
          authority: options.identityAuthority,
          payload: refundPayload,
        },
        async (tx) => {
          const current = await readPayment(tx, original.id);
          if ((current.custody ?? 'platform') !== 'platform') {
            throw new PayError(
              'This payment was paid to the business’s own wallet or the partner, so a refund is sent from there. Nothing was moved.',
              'pay.payment_not_in_our_custody',
            );
          }
          const done = CompletedRefundRow.array().parse(
            await tx`
              SELECT payload->>'amount' AS amount
                FROM pay.payment_events
               WHERE payment_id = ${current.id}
                 AND event = 'refunded'
                 AND payload->>'refundId' = ${explicitRefundId}
               LIMIT 1
            `,
          );
          if (done[0]) {
            if (done[0].amount !== null && done[0].amount !== formatAmount(amount)) {
              throw new PayError(
                `Refund id ${explicitRefundId} already completed for ${done[0].amount}; requested ${formatAmount(amount)} — use a new refundId for a different amount`,
                'pay.refund_id_conflict',
                {
                  refundId: explicitRefundId,
                  paymentId: current.id,
                  completedAmount: done[0].amount,
                  requested: formatAmount(amount),
                },
              );
            }
            return;
          }
          if (current.status !== 'captured' && current.status !== 'settled') {
            throw new PayError(
              `Payment ${current.id} has nothing captured (status ${current.status}) — refund refused`,
              'pay.nothing_captured',
              { paymentId: current.id, status: current.status },
            );
          }
        },
        (tx, admitted) => runPhase1({ tx, admitted, original, originalCapturedTxHashes }),
        svc.identityAuthorityGuard,
      );
    } catch (error) {
      if (error instanceof PayoutAdmissionError) throw new PayError(error.message, error.code);
      throw error;
    }
  })();

  if (prepared.replay) return prepared.view;

  const adapter = svc.rails.require(prepared.row.rail_adapter, 'refund');
  const railRef = prepared.row.rail_ref!;
  let result: RailResult;
  try {
    result = await withRailSpan(adapter.id, 'refund', async () =>
      adapter.refund(railRef, amount, {
        refundId: prepared.refundId,
        assetId: prepared.row.currency,
        capturedTxHashes: prepared.capturedTxHashes,
      }),
    );
  } catch (error) {
    await svc.accountRailOutcome({
      kind: 'throw',
      target: { level: 'merchant', merchantId: prepared.row.merchant_id },
      railId: prepared.row.rail_adapter,
    });
    throw error;
  }

  if (!result.ok && (prepared.resumed || adapter.refundIsIdempotentByRefundId === true)) {
    let provedNotSent = false;
    if (typeof adapter.refundIdempotencyKey === 'function' && typeof adapter.queryRefund === 'function') {
      const refundKey = adapter.refundIdempotencyKey(railRef, prepared.refundId);
      try {
        const queried = await withRailSpan(adapter.id, 'queryRefund', async () => adapter.queryRefund!(refundKey));
        provedNotSent = queried.status === 'not_sent';
      } catch {
        provedNotSent = false;
      }
    }
    if (!provedNotSent) {
      await svc.accountRailOutcome({
        kind: 'throw',
        target: { level: 'merchant', merchantId: prepared.row.merchant_id },
        railId: prepared.row.rail_adapter,
      });
      throw new PayError(
        result.failureReason
          ? `Resumed refund failed (${result.failureReason}) without proof nothing was sent; refund stays in flight`
          : 'Resumed refund failed without proof nothing was sent; refund stays in flight',
        'pay.rail_outcome_unknown',
        {
          failureCode: result.failureCode,
          refundId: prepared.refundId,
        },
      );
    }
  }

  const settled = await transaction(
    svc.sql,
    async (tx) => {
      const row = await lockPayment(tx, paymentId);
      const decided = await tx<Array<{ event: string }>>`
        SELECT event FROM pay.payment_events
         WHERE payment_id = ${row.id} AND event IN ('refunded', 'refund.reversed')
           AND payload->>'refundId' = ${prepared.refundId}
         LIMIT 1
      `;
      if (decided[0]) return { ok: decided[0].event === 'refunded', view: await svc.view(tx, row) };
      await appendEvent(tx, row.id, 'rail.refund', { ...railPayload(result), refundId: prepared.refundId });

      const reverseCall = {
        recipe: 'paymentRefundReverse' as const,
        input: {
          refundId: prepared.refundId,
          paymentId: row.id,
          merchantId: row.merchant_id,
          merchantUserId: prepared.merchant.userId,
          assetId: row.currency,
          amount: formatAmount(amount),
          rail: row.rail_adapter,
          source: prepared.source,
          ...(prepared.source === 'settled' && prepared.settledPot === 'user' ? { settledPot: 'user' as const } : {}),
        },
      };

      if (!result.ok) {
        svc.refuseSandboxLive(await svc.paymentIsSandbox(tx, row.id), postRecipeRequest(reverseCall).request);
        await postPayRecipe(svc.ledger, reverseCall);
        await appendEvent(tx, row.id, 'refund.reversed', {
          refundId: prepared.refundId,
          amount: formatAmount(amount),
          failureCode: result.failureCode ?? 'rail.failed',
        });
        await recordRefundReturnedIntoDispute(tx, {
          paymentId: row.id,
          merchantId: row.merchant_id,
          railId: row.rail_adapter,
          refundId: prepared.refundId,
          amount,
        });
        return { ok: false as const, view: await svc.view(tx, row) };
      }

      await appendEvent(tx, row.id, 'refunded', {
        refundId: prepared.refundId,
        amount: formatAmount(amount),
        source: prepared.source,
        railRef: result.railRef,
      });

      if (prepared.refunded + amount >= prepared.captured) {
        if (row.status === 'disputed') return { ok: true as const, view: await svc.view(tx, row) };
        return { ok: true as const, view: await svc.view(tx, await movePayment(tx, row, 'refunded')) };
      }

      return { ok: true as const, view: await svc.view(tx, row) };
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );

  if (!settled.ok) {
    await svc.accountRailOutcome({
      kind: 'failure',
      target: { level: 'merchant', merchantId: prepared.row.merchant_id },
      railId: prepared.row.rail_adapter,
      failureCode: result.failureCode,
      eventKey: `refund:${prepared.row.id}:${prepared.refundId}`,
    });
    throw new PayError(result.failureReason ?? 'Rail refused the refund', 'pay.rail_failed', {
      failureCode: result.failureCode,
      refundId: prepared.refundId,
    });
  }

  await svc.accountRailOutcome({
    kind: 'success',
    target: { level: 'merchant', merchantId: prepared.row.merchant_id },
    railId: prepared.row.rail_adapter,
  });
  svc.notifyPaymentEvent('payment.refunded', settled.view);
  return settled.view;
}

async function readCapturedTxHashes(tx: Queryable, paymentId: string): Promise<readonly string[] | undefined> {
  const rows = await tx`
    SELECT payload->'txHashes' AS tx_hashes
      FROM pay.payment_events
     WHERE payment_id = ${paymentId}
       AND event = 'rail.capture'
       AND payload->>'ok' = 'true'
     ORDER BY seq DESC
     LIMIT 1
  `;
  const raw: unknown = rows[0]?.tx_hashes;
  if (!Array.isArray(raw)) return undefined;
  const valid = raw.filter((h): h is string => typeof h === 'string' && h.length > 0);
  return valid.length > 0 ? valid : undefined;
}

export async function settledPotForPayment(
  svc: PayServiceInternal,
  sql: Queryable,
  paymentId: string,
  merchantUserId: string,
): Promise<'proceeds' | 'user'> {
  const rows = await sql<Array<{ settlement_id: string | null }>>`
    SELECT payload->>'settlementId' AS settlement_id
      FROM pay.payment_events
     WHERE payment_id = ${paymentId} AND event = 'settled'
     ORDER BY seq DESC
     LIMIT 1
  `;
  const settlementId = rows[0]?.settlement_id;
  if (!settlementId) {
    throw new PayError(`Payment ${paymentId} has no settlement post to draw a settled refund from`, 'pay.settlement_book_unrecognised', {
      paymentId,
    });
  }
  const settlement = await svc.getSettlement(settlementId, sql);
  const book = await readSettlementBook(svc.ledger, {
    merchantId: settlement.merchantId,
    merchantUserId,
    window: settlement.window,
    assetId: settlement.assetId,
  });
  if (book === 'legacy') return 'user';
  if (book === 'proceeds') return 'proceeds';
  throw new PayError(`Payment ${paymentId} settlement book is not recognised`, 'pay.settlement_book_unrecognised', {
    paymentId,
    settlementId,
  });
}

export async function chargebackSettledPot(
  svc: PayServiceInternal,
  paymentId: string,
  merchantUserId: string,
): Promise<'proceeds' | 'user'> {
  const settled = await svc.sql<Array<{ ok: number }>>`
    SELECT 1 AS ok FROM pay.payment_events
     WHERE payment_id = ${paymentId} AND event = 'settled'
     LIMIT 1
  `;
  if (settled.length === 0) return 'proceeds';
  return svc.settledPotForPayment(svc.sql, paymentId, merchantUserId);
}

export async function hasUnresolvedDispute(svc: PayServiceInternal, sql: Sql, merchantId: string, assetId: string): Promise<boolean> {
  const disputed = await sql<Array<{ id: string }>>`
    SELECT id FROM pay.payments
     WHERE merchant_id = ${merchantId}::uuid AND currency = ${assetId} AND status = 'disputed'
  `;
  for (const { id } of disputed) {
    const cases = await svc.disputeCases.listForPayment(id);
    if (cases.length === 0 || cases.some((c) => c.status === 'open' || c.status === 'contested')) return true;
  }
  return false;
}

export async function recognisedPayoutBook(
  svc: PayServiceInternal,
  input: {
    settlementId: string;
    merchantId: string;
    merchantUserId: string;
    window: string;
    assetId: string;
  },
): Promise<'legacy' | 'proceeds'> {
  const settlementTx = await svc.ledger.getTxByKey(settlementIdempotencyKey(input.merchantId, input.window, input.assetId));
  if (!settlementTx) {
    throw new PayError(`Settlement ${input.settlementId} has no settlement post`, 'pay.settlement_book_unrecognised', {
      settlementId: input.settlementId,
    });
  }
  const book = await classifySettlementTx(svc.ledger, settlementTx, {
    merchantId: input.merchantId,
    merchantUserId: input.merchantUserId,
    assetId: input.assetId,
  });
  if (book === 'legacy' || book === 'proceeds') return book;
  throw new PayError(`Settlement ${input.settlementId} ledger post is not a recognised settlement`, 'pay.settlement_book_unrecognised', {
    settlementId: input.settlementId,
  });
}

export async function recoverBookedRefund(
  svc: PayServiceInternal,
  error: unknown,
  input: {
    key: string;
    paymentId: string;
    refundId: string;
    merchantId: string;
    merchantUserId: string;
    assetId: string;
    rail: string;
    amount: Amount;
  },
): Promise<{ tx: LedgerTx; source: 'clearing' | 'settled'; settledPot: 'proceeds' | 'user' } | null> {
  if (!(error instanceof LedgerError) || (error.code !== 'pay.ledger_receipt_mismatch' && error.code !== 'ledger.idempotency_conflict')) {
    return null;
  }
  const booked = await svc.ledger.getTxByKey(input.key);
  if (
    !booked ||
    typeof booked.id !== 'string' ||
    !booked.id.trim() ||
    typeof booked.hash !== 'string' ||
    !booked.hash.trim() ||
    !Number.isFinite(booked.postedAt?.getTime()) ||
    booked.idempotencyKey !== input.key ||
    booked.module !== 'pay' ||
    booked.reason !== 'payment.refunded' ||
    booked.entries.length !== 2
  )
    return null;
  const credit = booked.entries.find((e) => e.direction === 'credit');
  const debit = booked.entries.find((e) => e.direction === 'debit');
  if (
    !credit ||
    !debit ||
    credit.txId !== booked.id ||
    debit.txId !== booked.id ||
    credit.assetId !== input.assetId ||
    debit.assetId !== input.assetId ||
    credit.amount !== debit.amount
  )
    return null;

  const boundary = (await svc.ledger.balance(railBoundary(input.rail, input.assetId))).accountId;
  if (!boundary || debit.accountId !== boundary) return null;
  const clearing = (await svc.ledger.balance(merchantClearing(input.merchantId, input.assetId))).accountId;
  const proceeds = (await svc.ledger.balance(merchantProceeds(input.merchantId, input.assetId))).accountId;
  const personal = (await svc.ledger.balance(userAvailable(input.merchantUserId, input.assetId))).accountId;
  const settledPot: 'proceeds' | 'user' = personal !== '' && credit.accountId === personal ? 'user' : 'proceeds';
  const source =
    credit.accountId === clearing
      ? ('clearing' as const)
      : credit.accountId === proceeds || settledPot === 'user'
        ? ('settled' as const)
        : null;
  if (!source) return null;

  if (booked.meta && Object.keys(booked.meta).length > 0) {
    const expectedMeta = { paymentId: input.paymentId, refundId: input.refundId, source, rail: input.rail };
    if (canonicalIdentityOperationIntent(booked.meta) !== canonicalIdentityOperationIntent(expectedMeta)) {
      return null;
    }
  }

  if (credit.amount !== input.amount) {
    throw new PayError(
      `Refund id ${input.refundId} is already booked for ${formatAmount(credit.amount)}; requested ${formatAmount(input.amount)} — use a new refundId for a different amount`,
      'pay.refund_id_conflict',
      {
        refundId: input.refundId,
        paymentId: input.paymentId,
        completedAmount: formatAmount(credit.amount),
        requested: formatAmount(input.amount),
      },
    );
  }
  return { tx: booked, source, settledPot: source === 'settled' ? settledPot : 'proceeds' };
}
