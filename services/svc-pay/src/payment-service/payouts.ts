import type { Queryable } from '@intafaced/db';
import { clearingPendingMessage, heldInSettlementOf } from './funds.js';
import { postPayRecipe } from '../ledger-receipt.js';
import { FRESH, settleGuardRefusal } from '../seams/guards.js';
import type { Sql } from 'postgres';
import { formatAmount, merchantProceeds, parseAmount, recipes } from '@intafaced/ledger-client';
import { assertRailMayMoveValue } from '../rails/posture.js';
import { assertPayoutDestinationKind, DestinationKindError } from '../payout-destination.js';
import {
  PayoutDestinationHeldError,
  PayoutDestinationMissingError,
  PayoutDestinationUnverifiedError,
} from '../merchant-payout-destination.js';
import { settlementLedgerPlan } from '../settlement-ledger.js';
import { dispatchedMarker, payoutRailKey, readDispatchedKey } from '../payout-dispatch.js';
import { encodeListCursor } from '../list-page.js';
import { safeFailure } from '../merchant-failure.js';
import { assertPayoutReserveWired } from '../control/reserve.js';
import { readPricingSnapshots } from '../control/snapshots.js';
import {
  finalizePayoutIdentity,
  PayoutAdmissionError,
  type PayoutAdmission,
  insertPayoutAdmission,
  loadPayoutAdmission,
  payoutTransaction,
  withPayoutLock,
} from '../payout-admission.js';
import { withMoneySpan, withRailSpan } from '../tracing.js';
import { moveSettlement } from './settlement-status.js';
import type {
  PayServiceInternal,
  SettlementDetailRow,
  SettlementLinePage,
  SettlementPage,
  SettlementRead,
  SettlementRecord,
  SettlementRow,
  SettlementStatus,
} from '../payment-service.js';
import {
  PayError,
  assertSettlementListLimit,
  legacyUserPayoutPlan,
  listFilters,
  payoutHoldKeys,
  readIncludedAmount,
  refuseUnusableRail,
  toSettlement,
} from './internal.js';

const PAST_THE_FINAL_CHECKPOINT = ['dispatched', 'rail_accepted', 'rail_refused', 'settled', 'reversed'];

/**
 * The final checkpoint cancelled this attempt (its identity intent is 'identity_cancelled', as a
 * suspension's drain or identity's own refusal leaves it), and nothing was held or sent for it.
 * The attempt closes so the settlement stays payable: once the merchant may be paid again, the next
 * call admits attempt + 1 and asks identity afresh. Without this the cancelled admission answered
 * every later call with pay.identity_admission_denied and the merchant's proceeds could never leave.
 * Runs under the payout lock; the update is a compare-and-set on the attempt, so a replay is a no-op.
 */
async function closeCancelledPayoutAttempt(svc: PayServiceInternal, connection: Sql, admission: PayoutAdmission): Promise<boolean> {
  const rows = await connection<Array<{ kind: string }>>`SELECT kind FROM pay.payout_outcomes WHERE admission_id=${admission.id}`;
  const kinds = new Set(rows.map((row) => row.kind));
  if (!kinds.has('identity_cancelled')) return false;
  if (PAST_THE_FINAL_CHECKPOINT.some((kind) => kinds.has(kind))) return false;
  const held = payoutHoldKeys(admission.settlement_id, admission.attempt);
  if ((await svc.ledger.getTxByKey(held.legacy)) || (await svc.ledger.getTxByKey(held.proceeds))) return false;
  const moved = await connection`
    UPDATE pay.settlements
       SET payout_attempts = payout_attempts + 1, updated_at = now()
     WHERE id = ${admission.settlement_id} AND status IN ('posted', 'failed') AND payout_attempts = ${admission.attempt}
    RETURNING id
  `;
  return moved.length > 0;
}

/** The rail did not answer within the owner's wait. Not a rail answer: the outcome is unknown. */
export class RailWaitElapsed extends Error {
  constructor(readonly waitedMs: number) {
    super(`rail did not answer within ${waitedMs} ms`);
    this.name = 'RailWaitElapsed';
  }
}

/**
 * Waits on the rail for at most `waitMs`; null waits as long as the rail takes. A late answer is
 * dropped on purpose: the dispatched key is already journalled, so reconcileDispatchedPayout asks
 * the rail what happened to it instead of trusting a reply nobody was waiting for.
 */
export async function boundedRailWait<T>(call: Promise<T>, waitMs: number | null): Promise<T> {
  if (waitMs === null) return call;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RailWaitElapsed(waitMs)), waitMs);
  });
  call.catch(() => undefined);
  try {
    return await Promise.race([call, elapsed]);
  } finally {
    clearTimeout(timer);
  }
}

export async function payoutSettlement(
  svc: PayServiceInternal,
  input: {
    settlementId: string;
    railId: string;
    destination?: { kind: string; ref: string };
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    keyEnv?: 'sandbox';
  },
): Promise<SettlementRecord> {
  if (input.destination !== undefined) {
    throw new PayError('A payout cannot name a destination', 'pay.payout_destination_not_allowed');
  }
  return withMoneySpan('pay.payoutSettlement', { operation: 'payout', settlementId: input.settlementId, rail: input.railId }, async () => {
    return withPayoutLock(svc.sql, input.settlementId, async (connection) => {
      let settlement = await svc.getSettlement(input.settlementId, connection);
      let admission = await loadPayoutAdmission(connection, settlement.id, settlement.payoutAttempts);
      if (admission) {
        if (
          admission.rail_id !== input.railId ||
          parseAmount(admission.net) !== settlement.net ||
          admission.asset_id !== settlement.assetId ||
          admission.window !== settlement.window ||
          admission.merchant_id !== settlement.merchantId
        ) {
          throw new PayError('Recovery parameters differ from the admitted payout', 'pay.payout_recovery_conflict');
        }
      }
      const resumedAdmission = admission !== null;
      if (settlement.status === 'paid_out') return settlement;
      if (settlement.status === 'pending') {
        const held = await heldInSettlementOf(connection, settlement.id);
        if (held.length > 0)
          throw new PayError(clearingPendingMessage(settlement.id, held), 'pay.payout_clearing_pending', {
            settlementId: settlement.id,
            clearing: held.map((h) => h.amount),
          });
      }
      if (settlement.status !== 'posted' && settlement.status !== 'failed')
        throw new PayError('Settlement is not payable', 'pay.invalid_transition');
      if (settlement.status === 'failed') {
        const [released] = await connection`
            SELECT 1 FROM pay.settlements WHERE id = ${settlement.id} AND failure_code = 'pay.settlement_released'
          `;
        if (released) throw new PayError('Settlement was released before it posted; nothing to pay out', 'pay.settlement_released');
      }
      if (input.keyEnv === 'sandbox' || (await svc.settlementIncludesSandbox(connection, settlement.id))) {
        svc.refuseSandboxLive(
          true,
          recipes.merchantProceedsPayoutSettle({
            merchantId: settlement.merchantId,
            assetId: settlement.assetId,
            amount: settlement.net,
            rail: input.railId,
            withdrawalId: `${settlement.id}:${settlement.payoutAttempts}`,
          }),
        );
      }
      const adapter = svc.rails.require(admission?.rail_id ?? input.railId, 'payout');
      assertRailMayMoveValue(adapter, 'payout', svc.valueMovement);
      refuseUnusableRail(adapter, svc.now());
      let payoutBook: 'legacy' | 'proceeds' | undefined;
      if (!admission) {
        await assertPayoutReserveWired(connection, settlement.merchantId);
        const held = payoutHoldKeys(settlement.id, settlement.payoutAttempts);
        if ((await svc.ledger.getTxByKey(held.legacy)) || (await svc.ledger.getTxByKey(held.proceeds)))
          throw new PayError('Original payout owner record is missing', 'pay.payout_admission_missing');
        const merchant = await svc.getMerchant(settlement.merchantId, connection);
        payoutBook = await svc.recognisedPayoutBook({
          settlementId: settlement.id,
          merchantId: merchant.id,
          merchantUserId: merchant.userId,
          window: settlement.window,
          assetId: settlement.assetId,
        });
        if (payoutBook === 'proceeds') {
          const available = (await svc.ledger.balance(merchantProceeds(merchant.id, settlement.assetId))).amount;
          if (available < settlement.net) {
            const inFlight = await connection`
                SELECT 1
                  FROM pay.payments p
                  JOIN pay.payment_events r ON r.payment_id = p.id AND r.event = 'refund.posted'
                 WHERE p.merchant_id = ${settlement.merchantId}::uuid
                   AND p.currency = ${settlement.assetId}
                   AND NOT EXISTS (
                     SELECT 1 FROM pay.payment_events d
                      WHERE d.payment_id = p.id AND d.event IN ('refunded', 'refund.reversed')
                        AND d.payload->>'refundId' = r.payload->>'refundId'
                   )
                 LIMIT 1
              `;
            if (inFlight[0] || (await svc.hasUnresolvedDispute(connection, settlement.merchantId, settlement.assetId))) {
              throw new PayError(
                `Settlement ${settlement.id} cannot be paid out while a refund or dispute for this merchant is unresolved`,
                'pay.refund_in_flight',
                { settlementId: settlement.id },
              );
            }
            if (available <= 0n) {
              throw new PayError(
                `Settlement ${settlement.id} has nothing left to pay out (refunds drew on its proceeds)`,
                'pay.settlement_exceeds_proceeds',
                { settlementId: settlement.id },
              );
            }
            await connection`
                UPDATE pay.settlements
                   SET net = ${formatAmount(available)}::numeric,
                       gross = fees + ${formatAmount(available)}::numeric,
                       updated_at = now()
                 WHERE id = ${settlement.id}::uuid AND status IN ('posted', 'failed')
                   AND payout_attempts = ${settlement.payoutAttempts}
              `;
            settlement = await svc.getSettlement(settlement.id, connection);
          }
        }
        const destination = await svc.resolvePayoutDestination(adapter.id, merchant.id, connection);
        admission = await insertPayoutAdmission(
          connection,
          {
            settlement_id: settlement.id,
            merchant_id: merchant.id,
            merchant_user_id: merchant.userId,
            attempt: settlement.payoutAttempts,
            business_id: settlement.payoutAttempts === 0 ? settlement.id : `${settlement.id}:${settlement.payoutAttempts}`,
            net: formatAmount(settlement.net),
            asset_id: settlement.assetId,
            rail_id: adapter.id,
            destination_kind: destination.kind,
            destination_ref: destination.ref,
            window: settlement.window,
          },
          async (tx) => {
            svc.assertMerchantActive(await svc.lockMerchantEligibility(tx, merchant.id));
            const held = payoutHoldKeys(settlement.id, settlement.payoutAttempts);
            if ((await svc.ledger.getTxByKey(held.legacy)) || (await svc.ledger.getTxByKey(held.proceeds)))
              throw new PayError(
                'Unrecorded payout requires attributed recovery; hold alone cannot establish original destination',
                'pay.payout_admission_missing',
              );
            const locked = await tx`SELECT status,payout_attempts FROM pay.settlements WHERE id=${settlement.id} FOR UPDATE`;
            if (
              !locked[0] ||
              !['posted', 'failed'].includes(String(locked[0].status)) ||
              Number(locked[0].payout_attempts) !== settlement.payoutAttempts
            )
              throw new PayError('Settlement changed before admission', 'pay.payout_recovery_conflict');
            await svc.guards.beforePayoutAdmit({
              tx,
              settlementId: settlement.id,
              merchantId: merchant.id,
              assetId: settlement.assetId,
              amount: settlement.net,
              railId: adapter.id,
              destination: { kind: destination.kind, ref: destination.ref },
              attempt: settlement.payoutAttempts,
              replay: FRESH,
            });
          },
          svc.identityOperationAdmission,
          input.identityAuthority,
          svc.identityAuthorityGuard,
        );
        await svc.afterPayoutAdmission?.();
      }
      try {
        await finalizePayoutIdentity(
          connection,
          admission,
          async (tx) => svc.assertMerchantActive(await svc.lockMerchantEligibility(tx, admission!.merchant_id)),
          svc.identityOperationAdmission,
          svc.identityAuthorityGuard,
        );
      } catch (error) {
        if (error instanceof PayoutAdmissionError) {
          const closed = error.code === 'pay.identity_admission_denied' && (await closeCancelledPayoutAttempt(svc, connection, admission));
          throw new PayError(
            error.message,
            error.code,
            closed ? { settlementId: admission.settlement_id, attemptClosed: admission.attempt } : undefined,
          );
        }
        throw error;
      }
      const proceedsPlan = settlementLedgerPlan({
        settlementId: admission.settlement_id,
        payoutAttempt: admission.attempt,
        merchantId: admission.merchant_id,
        assetId: admission.asset_id,
        amount: parseAmount(admission.net),
        railId: admission.rail_id,
        destinationKind: admission.destination_kind,
      });
      const book =
        payoutBook ??
        (await svc.recognisedPayoutBook({
          settlementId: admission.settlement_id,
          merchantId: admission.merchant_id,
          merchantUserId: admission.merchant_user_id,
          window: admission.window,
          assetId: admission.asset_id,
        }));
      const plan =
        book === 'legacy'
          ? legacyUserPayoutPlan(
              admission.merchant_user_id,
              admission.asset_id,
              parseAmount(admission.net),
              admission.rail_id,
              proceedsPlan.withdrawalId,
              proceedsPlan.destinationKind,
            )
          : proceedsPlan;
      const outcomes = await connection`SELECT kind,payload FROM pay.payout_outcomes WHERE admission_id=${admission.id}`;
      let accepted = outcomes.find((outcome) => outcome.kind === 'rail_accepted')?.payload as { railRef: string } | undefined;
      let refused = outcomes.find((outcome) => outcome.kind === 'rail_refused')?.payload as
        { failureReason: string; failureCode: string } | undefined;
      const dispatched = outcomes.find((outcome) => outcome.kind === 'dispatched');
      const priorDispatched = dispatched !== undefined;
      let freshRail: 'accepted' | 'refused' | null = null;
      if (!refused && !accepted) {
        const instruction = {
          settlementId: admission.business_id,
          merchantId: admission.merchant_id,
          amount: parseAmount(admission.net),
          assetId: admission.asset_id,
          window: admission.window,
          destination: { kind: admission.destination_kind, ref: admission.destination_ref },
        };
        const idempotencyKey = payoutRailKey(adapter, instruction);
        if (!idempotencyKey) {
          throw new PayError('Payout rail does not name an idempotency key; refusing before the hold', 'pay.rail_outcome_unknown', {
            settlementId: admission.settlement_id,
          });
        }
        const storedKey = readDispatchedKey(dispatched?.payload);
        if (priorDispatched && storedKey !== idempotencyKey) {
          throw new PayError('Dispatched payout key does not match the rail key; hold kept', 'pay.rail_outcome_unknown', {
            settlementId: admission.settlement_id,
            idempotencyKey: storedKey,
            state: 'dispatched',
          });
        }
        const holdBooked = resumedAdmission && (await svc.ledger.getTxByKey(plan.holdKey)) !== null;
        await svc.guards.beforePayoutExecute({
          sql: connection,
          settlementId: admission.settlement_id,
          merchantId: admission.merchant_id,
          assetId: admission.asset_id,
          amount: parseAmount(admission.net),
          railId: admission.rail_id,
          destination: { kind: admission.destination_kind, ref: admission.destination_ref },
          attempt: admission.attempt,
          replay: holdBooked ? { kind: 'recovery', reason: 'payout_hold_booked' } : FRESH,
        });
        await postPayRecipe(svc.ledger, plan.hold);
        if (!priorDispatched) {
          await payoutTransaction(connection, async (tx) => {
            await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission!.id},'dispatched',${tx.json(dispatchedMarker(idempotencyKey, plan.holdKey))}) ON CONFLICT DO NOTHING`;
          });
        }
        const unknownDispatch = (message: string) =>
          new PayError(message, 'pay.rail_outcome_unknown', {
            settlementId: admission!.settlement_id,
            idempotencyKey,
            state: 'dispatched',
          });
        let result: Awaited<ReturnType<typeof adapter.payout>>;
        try {
          result = await withRailSpan(adapter.id, 'payout', () => boundedRailWait(adapter.payout(instruction), svc.payoutRailWaitMs));
        } catch (error) {
          await svc.accountRailOutcome({
            kind: 'throw',
            target: { level: 'merchant', merchantId: admission.merchant_id },
            railId: admission.rail_id,
            connection,
          });
          if (error instanceof RailWaitElapsed) {
            throw new PayError(
              `Payout rail did not answer within ${error.waitedMs} ms; the hold stays until the rail says what happened to the original key`,
              'pay.rail_outcome_unknown',
              { settlementId: admission.settlement_id, idempotencyKey, state: 'dispatched', waitedMs: error.waitedMs },
            );
          }
          if (priorDispatched) throw unknownDispatch('Earlier payout dispatch is unknown; original hold remains');
          throw error;
        }
        if (!result.ok) {
          if (priorDispatched) {
            await svc.accountRailOutcome({
              kind: 'throw',
              target: { level: 'merchant', merchantId: admission.merchant_id },
              railId: admission.rail_id,
              connection,
            });
            throw unknownDispatch('Earlier payout dispatch is unknown; a later refusal is not proof the rail did not send');
          }
          freshRail = 'refused';
          refused = { failureReason: result.failureReason ?? 'Rail refused', failureCode: result.failureCode ?? 'rail.failed' };
          await connection`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission.id},'rail_refused',${connection.json(refused)})`;
        } else {
          if (result.amount !== parseAmount(admission.net) || result.assetId !== admission.asset_id) {
            if (priorDispatched) throw unknownDispatch('Earlier payout dispatch is unknown; rail answer does not match the hold');
            throw new PayError('Payout rail amount or asset differs', 'pay.rail_amount_mismatch');
          }
          freshRail = 'accepted';
          accepted = { railRef: result.railRef };
          await connection`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission.id},'rail_accepted',${connection.json(accepted)})`;
        }
      }
      if (!accepted) {
        await postPayRecipe(svc.ledger, plan.reverse);
        await payoutTransaction(connection, async (tx) => {
          await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission!.id},'reversed','{}') ON CONFLICT DO NOTHING`;
          await moveSettlement(tx, settlement.id, {
            to: 'failed',
            payoutAttempts: admission!.attempt + 1,
            failureCode: (safeFailure(refused?.failureCode ?? 'rail.failed') ?? { code: 'pay.failed' }).code,
          });
        });
        if (freshRail === 'refused') {
          await svc.accountRailOutcome({
            kind: 'failure',
            target: { level: 'merchant', merchantId: admission.merchant_id },
            railId: admission.rail_id,
            failureCode: refused?.failureCode,
            eventKey: `payout:${admission.settlement_id}:${admission.attempt}`,
            connection,
          });
        }
        throw new PayError(refused?.failureReason ?? 'Rail refused payout', 'pay.rail_failed', { failureCode: refused?.failureCode });
      }
      await postPayRecipe(svc.ledger, plan.settle);
      await payoutTransaction(connection, async (tx) => {
        await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission!.id},'settled','{}') ON CONFLICT DO NOTHING`;
        await moveSettlement(tx, settlement.id, { to: 'paid_out', payoutMethod: admission!.rail_id, payoutRef: accepted!.railRef });
      });
      if (freshRail === 'accepted') {
        await svc.accountRailOutcome({
          kind: 'success',
          target: { level: 'merchant', merchantId: admission.merchant_id },
          railId: admission.rail_id,
          connection,
        });
      }
      return { ...settlement, status: 'paid_out' as const, payoutMethod: admission.rail_id, payoutRef: accepted.railRef };
    });
  }).catch(async (error) => {
    await settleGuardRefusal(error);
    if (error instanceof PayoutAdmissionError) throw new PayError(error.message, error.code);
    throw error;
  });
}

export async function reconcileDispatchedPayout(svc: PayServiceInternal, settlementId: string): Promise<SettlementRecord> {
  return withMoneySpan('pay.reconcileDispatchedPayout', { operation: 'payout', settlementId }, async () => {
    return withPayoutLock(svc.sql, settlementId, async (connection) => {
      const settlement = await svc.getSettlement(settlementId, connection);
      if (settlement.status === 'paid_out') return settlement;
      const admission = await loadPayoutAdmission(connection, settlement.id, settlement.payoutAttempts);
      if (!admission) {
        if (settlement.status === 'failed') return settlement;
        throw new PayError('Payout has no admission to reconcile', 'pay.invalid_transition');
      }
      const outcomes = await connection`SELECT kind,payload FROM pay.payout_outcomes WHERE admission_id=${admission.id}`;
      const accepted = outcomes.find((outcome) => outcome.kind === 'rail_accepted')?.payload as { railRef: string } | undefined;
      const reversed = outcomes.some((outcome) => outcome.kind === 'reversed');
      const settled = outcomes.some((outcome) => outcome.kind === 'settled');
      if (reversed) return svc.getSettlement(settlementId, connection);
      const proceedsPlan = settlementLedgerPlan({
        settlementId: admission.settlement_id,
        payoutAttempt: admission.attempt,
        merchantId: admission.merchant_id,
        assetId: admission.asset_id,
        amount: parseAmount(admission.net),
        railId: admission.rail_id,
        destinationKind: admission.destination_kind,
      });
      const book = await svc.recognisedPayoutBook({
        settlementId: admission.settlement_id,
        merchantId: admission.merchant_id,
        merchantUserId: admission.merchant_user_id,
        window: admission.window,
        assetId: admission.asset_id,
      });
      const plan =
        book === 'legacy'
          ? legacyUserPayoutPlan(
              admission.merchant_user_id,
              admission.asset_id,
              parseAmount(admission.net),
              admission.rail_id,
              proceedsPlan.withdrawalId,
              proceedsPlan.destinationKind,
            )
          : proceedsPlan;
      let railRef = accepted?.railRef;
      if (!railRef) {
        const dispatched = outcomes.find((outcome) => outcome.kind === 'dispatched');
        const idempotencyKey = readDispatchedKey(dispatched?.payload);
        if (!dispatched || !idempotencyKey) {
          throw new PayError('Payout was not dispatched; there is no original key to query', 'pay.invalid_transition');
        }
        const adapter = svc.rails.require(admission.rail_id, 'payout');
        if (typeof adapter.queryPayout !== 'function') {
          throw new PayError('Payout rail has no status query; dispatched hold stays', 'pay.rail_outcome_unknown', {
            settlementId,
            idempotencyKey,
            state: 'dispatched',
          });
        }
        let queried: Awaited<ReturnType<NonNullable<typeof adapter.queryPayout>>>;
        try {
          queried = await adapter.queryPayout(idempotencyKey);
        } catch {
          throw new PayError('Payout rail status query failed; dispatched hold stays', 'pay.rail_outcome_unknown', {
            settlementId,
            idempotencyKey,
            state: 'dispatched',
          });
        }
        if (queried.status === 'unknown') {
          throw new PayError('Payout rail cannot say whether the original key was sent; hold stays', 'pay.rail_outcome_unknown', {
            settlementId,
            idempotencyKey,
            state: 'dispatched',
          });
        }
        if (queried.status === 'reverted' && !queried.final) {
          throw new PayError('Payout send reverted on the chain, not final yet; hold stays', 'pay.rail_outcome_unknown', {
            settlementId,
            idempotencyKey,
            state: 'dispatched',
          });
        }
        if (queried.status === 'not_sent' || queried.status === 'reverted') {
          const failureCode = queried.status === 'reverted' ? 'rail.reverted' : 'rail.not_sent';
          const failureReason =
            queried.status === 'reverted'
              ? 'Rail status query found the original key sent and reverted on the chain'
              : 'Rail status query confirmed the original key was not sent';
          await postPayRecipe(svc.ledger, plan.reverse);
          await payoutTransaction(connection, async (tx) => {
            await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission.id},'rail_refused',${tx.json({ failureReason, failureCode })}) ON CONFLICT DO NOTHING`;
            await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission.id},'reversed','{}') ON CONFLICT DO NOTHING`;
            await moveSettlement(tx, settlement.id, {
              to: 'failed',
              payoutAttempts: admission.attempt + 1,
              failureCode: (safeFailure(failureCode) ?? { code: 'pay.failed' }).code,
            });
          });
          await svc.accountRailOutcome({
            kind: 'failure',
            target: { level: 'merchant', merchantId: admission.merchant_id },
            railId: admission.rail_id,
            failureCode,
            eventKey: `payout:${admission.settlement_id}:${admission.attempt}`,
            connection,
          });
          return svc.getSettlement(settlementId, connection);
        }
        if (
          (queried.amount !== null && queried.amount !== parseAmount(admission.net)) ||
          (queried.assetId !== null && queried.assetId !== admission.asset_id) ||
          !queried.railRef.trim()
        ) {
          throw new PayError('Payout rail status does not match the held payout', 'pay.rail_amount_mismatch', {
            settlementId,
            idempotencyKey,
            state: 'dispatched',
          });
        }
        railRef = queried.railRef;
        await connection`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission.id},'rail_accepted',${connection.json({ railRef })})`;
      }
      if (settled) return svc.getSettlement(settlementId, connection);
      await postPayRecipe(svc.ledger, plan.settle);
      await payoutTransaction(connection, async (tx) => {
        await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${admission.id},'settled','{}') ON CONFLICT DO NOTHING`;
        await moveSettlement(tx, settlement.id, { to: 'paid_out', payoutMethod: admission.rail_id, payoutRef: railRef! });
      });
      await svc.accountRailOutcome({
        kind: 'success',
        target: { level: 'merchant', merchantId: admission.merchant_id },
        railId: admission.rail_id,
        connection,
      });
      return {
        ...(await svc.getSettlement(settlementId, connection)),
        status: 'paid_out' as const,
        payoutMethod: admission.rail_id,
        payoutRef: railRef,
      };
    });
  });
}

export async function resolvePayoutDestination(
  svc: PayServiceInternal,
  railId: string,
  merchantId: string,
  connection?: Sql,
): Promise<{ kind: string; ref: string }> {
  try {
    const stored = await svc.payoutDestinations.require({ merchantId, railId, connection });
    assertPayoutDestinationKind(railId, stored);
    return stored;
  } catch (err) {
    if (err instanceof PayoutDestinationMissingError) {
      throw new PayError(err.message, 'pay.payout_destination_missing', { merchantId, railId });
    }
    if (err instanceof PayoutDestinationUnverifiedError) {
      throw new PayError(err.message, 'pay.payout_destination_unverified', { merchantId, railId });
    }
    if (err instanceof PayoutDestinationHeldError) {
      throw new PayError(err.message, 'pay.payout_destination_held', {
        merchantId,
        railId,
        activatesAt: err.activatesAt.toISOString(),
      });
    }
    if (err instanceof DestinationKindError) {
      throw new PayError(err.message, err.code);
    }
    throw err;
  }
}

export async function getSettlement(
  svc: PayServiceInternal,
  settlementId: string,
  connection: Queryable = svc.sql,
): Promise<SettlementRecord> {
  const rows = await connection<SettlementRow[]>`
    SELECT id, merchant_id, "window", asset_id, gross, fees, net, payout_method, payout_ref, payout_attempts, status
      FROM pay.settlements WHERE id = ${settlementId}
  `;
  const row = rows[0];
  if (!row) throw new PayError(`Settlement ${settlementId} not found`, 'pay.settlement_not_found');
  return toSettlement(row);
}

export async function listSettlements(
  svc: PayServiceInternal,
  input: {
    merchantId: string;
    status?: SettlementStatus;
    limit?: number;
    cursor?: string;
    search?: string;
    assetId?: string;
    from?: string;
    to?: string;
  },
): Promise<SettlementPage> {
  await svc.getMerchant(input.merchantId);
  const limit = assertSettlementListLimit(input.limit);
  const filters = listFilters(input);
  svc.assertListStatus(input.status, ['pending', 'posted', 'paid_out', 'failed']);
  const cursorAt = filters.cursor?.createdAtCursor ?? null;
  const cursorId = filters.cursor?.id ?? null;
  const rows = await svc.sql<Array<SettlementDetailRow>>`
    SELECT id, merchant_id, "window", asset_id, gross, fees, net,
           payout_method, payout_ref, payout_attempts, status,
           created_at, sent_at, settled_at, failed_at, failure_code,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
      FROM pay.settlements
     WHERE merchant_id = ${input.merchantId}
       AND (${input.status ?? null}::text IS NULL OR status::text = ${input.status ?? null})
       AND (${filters.assetId}::text IS NULL OR asset_id = ${filters.assetId})
       AND (${filters.from}::timestamptz IS NULL OR created_at >= ${filters.from})
       AND (${filters.to}::timestamptz IS NULL OR created_at < ${filters.to})
       AND (
         ${filters.search}::text IS NULL
         OR id::text = lower(${filters.search})
         OR "window" = ${filters.search}
         OR payout_ref = ${filters.search}
       )
       AND (
         ${cursorAt}::timestamptz IS NULL
         OR (created_at, id) < (${cursorAt}::timestamptz, ${cursorId}::uuid)
       )
     ORDER BY created_at DESC, id DESC
     LIMIT ${limit + 1}
  `;
  return svc.settlementPage(rows, limit);
}

export async function readSettlement(svc: PayServiceInternal, settlementId: string): Promise<SettlementRead> {
  const rows = await svc.sql<SettlementDetailRow[]>`
    SELECT id, merchant_id, "window", asset_id, gross, fees, net,
           payout_method, payout_ref, payout_attempts, status,
           created_at, sent_at, settled_at, failed_at, failure_code,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
      FROM pay.settlements WHERE id = ${settlementId}
  `;
  const row = rows[0];
  if (!row) throw new PayError(`Settlement ${settlementId} not found`, 'pay.settlement_not_found');
  const page = await svc.settlementPage([row], 1);
  return page.items[0]!;
}

export async function listSettlementLines(
  svc: PayServiceInternal,
  input: { settlementId: string; limit?: number; cursor?: string },
): Promise<SettlementLinePage> {
  const limit = assertSettlementListLimit(input.limit);
  const filters = listFilters({ cursor: input.cursor });
  const cursorAt = filters.cursor?.createdAtCursor ?? null;
  const cursorId = filters.cursor?.id ?? null;
  const rows = await svc.sql<
    Array<{ id: string; included_amount: string | null; currency: string; created_at: Date; created_at_cursor: string }>
  >`
    SELECT id, included_amount, currency, created_at, created_at_cursor FROM (
      SELECT DISTINCT ON (p.id) p.id, e.payload->>'amount' AS included_amount, p.currency, p.created_at,
             to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
        FROM pay.payment_events e
        JOIN pay.payments p ON p.id = e.payment_id
        JOIN pay.settlements s ON s.id = ${input.settlementId}::uuid
       WHERE e.event = 'settlement.included'
         AND e.payload->>'settlementId' = s.id::text
         AND p.merchant_id = s.merchant_id
       ORDER BY p.id, e.seq
    ) lines
     WHERE (
       ${cursorAt}::timestamptz IS NULL
       OR (created_at, id) > (${cursorAt}::timestamptz, ${cursorId}::uuid)
     )
     ORDER BY created_at ASC, id ASC
     LIMIT ${limit + 1}
  `;
  const pageRows = rows.slice(0, limit);
  const last = pageRows[pageRows.length - 1];
  return {
    items: pageRows.map((row) => {
      const included = readIncludedAmount(row.included_amount);
      return {
        paymentId: row.id,
        amount: included.amount,
        assetId: row.currency,
        createdAt: row.created_at,
        includedAmountKnown: included.includedAmountKnown,
      };
    }),
    nextCursor: rows.length > limit && last ? encodeListCursor(last.created_at_cursor, last.id) : null,
  };
}

export async function settlementPage(svc: PayServiceInternal, rows: SettlementDetailRow[], limit: number): Promise<SettlementPage> {
  const pageRows = rows.slice(0, limit);
  const snapshots = await readPricingSnapshots(
    svc.sql,
    'settlement',
    pageRows.map((row) => row.id),
  );
  const items = pageRows.map((row) => {
    const failed = row.status === 'failed';
    return {
      ...toSettlement(row),
      createdAt: row.created_at,
      sentAt: row.sent_at,
      settledAt: row.settled_at,
      failedAt: failed ? row.failed_at : null,
      failure: failed ? safeFailure(row.failure_code) : null,
      pricingSnapshot: snapshots.get(row.id) ?? null,
    };
  });
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeListCursor(last.created_at_cursor, last.id) : null,
  };
}
