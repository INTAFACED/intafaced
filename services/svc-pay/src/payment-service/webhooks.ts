import { transaction } from '@intafaced/db';
import { formatAmount } from '@intafaced/ledger-client';
import { type RailAdapter, type RailEvent, type RailWebhookRequest } from '../rails/rail-adapter.js';
import { type ChargebackLedgerEffect } from '../chargeback-ledger-effect.js';
import { recordRailDisputeDeadline } from '../merchant-ops/dispute-deadlines.js';
import { withMoneySpan } from '../tracing.js';
import {
  DisputeCaseError,
  isTerminalDisputeStatus,
  railOutcomeConflicts,
  refuseChargebackNothingToReverse,
  type RailResolutionOutcome,
} from '../fraud/dispute-case.js';
import { recordDisputeOutcomeConflict } from '../fraud/dispute-outcome-conflict.js';
import type { PayService, PayServiceInternal, PaymentRow, PaymentStatus, PaymentView, WebhookOutcome } from '../payment-service.js';
import { PayError, appendEvent, lockPayment, movePayment, totalsFor } from './internal.js';
import { payerNameHoldOf } from '../payer-name/holds.js';
import { fundsHeldOf, fundsStateOf, recordFundsAvailable, recordFundsPending } from './funds.js';
import {
  deliveryFactsOf,
  lostToFailure,
  markerOf,
  markerPayloadOf,
  recordCaptureAfterFailure,
  recordWebhookEventConflict,
  sameDelivery,
} from './webhook-replay.js';

export async function handleWebhook(svc: PayServiceInternal, railId: string, request: RailWebhookRequest): Promise<WebhookOutcome> {
  const adapter = svc.rails.require(railId, 'webhook');

  const event = adapter.verifyWebhook(request);
  if (!event) {
    throw new PayError('Webhook signature verification failed', 'pay.webhook_invalid', { railId });
  }

  return withMoneySpan('pay.webhook', { operation: 'webhook', rail: railId, railRef: event.railRef }, async () =>
    svc.applyWebhook(adapter, event),
  );
}

export async function applyWebhook(svc: PayServiceInternal, adapter: RailAdapter, event: RailEvent): Promise<WebhookOutcome> {
  const rows = await svc.sql<PaymentRow[]>`
    SELECT id, merchant_id, profile_id, amount, currency, method, rail_adapter, rail_ref, status, created_at
      FROM pay.payments WHERE rail_adapter = ${adapter.id} AND rail_ref = ${event.railRef}
  `;
  const payment = rows[0];

  if (!payment) {
    const chain = event.chain;
    if (svc.custodyDeposits && event.type === 'captured' && chain && event.amount !== undefined && event.assetId) {
      const received = await svc.custodyDeposits.receive({
        address: event.railRef,
        txHash: chain.txHash,
        outputIndex: chain.logIndex,
        assetId: event.assetId,
        amount: event.amount,
        confirmations: chain.confirmations,
      });
      if (received.state === 'recorded') {
        return { railId: adapter.id, eventId: event.eventId, type: event.type, duplicate: false, paymentId: null, applied: true };
      }
    }
    if (svc.custodyDeposits?.reverse && event.type === 'chain.reorged' && chain) {
      const reversed = await svc.custodyDeposits.reverse({ address: event.railRef, txHash: chain.txHash, outputIndex: chain.logIndex });
      if (reversed.state !== 'unmatched') {
        const applied = reversed.state === 'recorded';
        return { railId: adapter.id, eventId: event.eventId, type: event.type, duplicate: false, paymentId: null, applied };
      }
    }
    throw new PayError(`No payment for ${adapter.id} reference ${event.railRef}`, 'pay.webhook_unmatched', {
      railId: adapter.id,
      railRef: event.railRef,
      eventId: event.eventId,
    });
  }

  if (event.type === 'chain.reorged') {
    throw new PayError(`Chain reorg for ${adapter.id} payment ${payment.id} is not acted on`, 'pay.webhook_unmatched', {
      railId: adapter.id,
      railRef: event.railRef,
      eventId: event.eventId,
    });
  }

  const deliveryKey = `${adapter.id}:${event.eventId}`;

  const facts = deliveryFactsOf(payment.id, event);
  const seen = await markerOf(svc.sql, deliveryKey);
  if (seen && !sameDelivery(seen, facts)) {
    await recordWebhookEventConflict(svc.sql, {
      railId: adapter.id,
      railEventId: deliveryKey,
      merchantId: payment.merchant_id,
      stored: seen,
      incoming: facts,
    });
    throw new PayError(`Rail event ${deliveryKey} was already recorded for a different delivery`, 'pay.webhook_event_conflict', {
      railId: adapter.id,
      railRef: event.railRef,
      eventId: event.eventId,
    });
  }
  if (seen) {
    return { railId: adapter.id, eventId: event.eventId, type: event.type, duplicate: true, paymentId: payment.id, applied: false };
  }

  const captureAfterFailure = () =>
    recordCaptureAfterFailure(svc.sql, {
      railId: adapter.id,
      railEventId: deliveryKey,
      merchantId: payment.merchant_id,
      status: 'failed',
      incoming: facts,
    });

  let applied = false;
  const nameHeld = async () => adapter.checksPayerName === true && (await payerNameHoldOf(svc.sql, payment.id)) !== null;
  const takeIn = event.type === 'authorized' || event.type === 'captured';
  if (takeIn && payment.status === 'created' && (await nameHeld())) {
    applied = true;
  } else
    switch (event.type) {
      case 'authorized':
        if (payment.status === 'created') {
          if ((await svc.authorize(payment.id)).status === 'created') {
            if (!(await nameHeld())) return stillPending(adapter, event, payment.id);
          }
          applied = true;
        }
        break;
      case 'captured':
        try {
          if (payment.status === 'authorized') {
            await svc.capture(payment.id);
            applied = true;
          } else if (payment.status === 'created') {
            if ((await svc.authorize(payment.id)).status === 'created') {
              if (!(await nameHeld())) return stillPending(adapter, event, payment.id);
            } else await svc.capture(payment.id);
            applied = true;
          } else if (payment.status === 'failed') {
            await captureAfterFailure();
          }
        } catch (err) {
          if (!lostToFailure(err)) throw err;
          await captureAfterFailure();
        }
        break;
      case 'failed':
        if (payment.status === 'created' || payment.status === 'authorized') {
          await svc.markFailed(payment.id, event.failureCode ?? 'rail.failed');
          applied = true;
        }
        break;
      case 'funds.available':
      case 'funds.pending': {
        applied = await transaction(svc.sql, async (tx) => {
          const locked = await lockPayment(tx, payment.id);
          if (event.type === 'funds.available') {
            const state = await fundsStateOf(tx, payment.id);
            const beforeCapture = locked.status === 'created' || locked.status === 'authorized';
            if (state.available || (!state.pending && !beforeCapture)) return false;
            await recordFundsAvailable(tx, payment.id, { at: event.occurredAt, railEventId: deliveryKey });
            return true;
          }
          if (locked.status !== 'captured' || !(await fundsHeldOf(tx, payment.id)).held) return false;
          await recordFundsPending(tx, payment.id, {
            ...(event.availableOn ? { availableOn: event.availableOn } : {}),
            source: 'rail.webhook',
            railEventId: deliveryKey,
          });
          return true;
        });
        break;
      }
      case 'refunded':
      case 'payout.completed':
        break;
      case 'dispute.opened': {
        const disputeId = event.disputeId?.trim();
        if (disputeId) {
          const amount = event.amount === undefined ? payment.amount : formatAmount(event.amount);
          const assetId = event.assetId ?? payment.currency;
          await svc.withChargebackOutcomeLock(disputeId, async () => {
            const current = await svc.disputeCases.get(disputeId);
            if (current && isTerminalDisputeStatus(current.status)) {
              applied = true;
              return;
            }
            const wire = await svc.postChargebackOpenOrRefuse({
              disputeId,
              paymentId: payment.id,
              merchantId: payment.merchant_id,
              amount,
              assetId,
            });
            const mark = {
              disputeId,
              reasonCode: event.reasonCode ?? null,
              ledgerWire: wire.ledgerPost ? ('posted' as const) : ('refused' as const),
              ledgerTxId: wire.ledgerPost?.txId ?? null,
            };
            const marked = await svc.markDisputedIfLive(payment.id, mark);
            await svc.disputeCases.open({
              disputeId,
              paymentId: payment.id,
              merchantId: payment.merchant_id,
              amount,
              assetId,
              reasonCode: event.reasonCode ?? null,
              paymentMarkedDisputed: marked,
              ledgerPost: wire.ledgerPost,
              ledgerRefuse: wire.ledgerRefuse,
            });
            await svc.markDisputedIfLive(payment.id, mark);
            await recordRailDisputeDeadline(svc.sql, {
              merchantId: payment.merchant_id,
              disputeId,
              evidenceDueBy: event.evidenceDueBy ?? null,
              railEventId: deliveryKey,
            });
            applied = true;
          });
        }
        break;
      }
      case 'dispute.won':
      case 'dispute.lost':
      case 'dispute.closed': {
        const disputeId = event.disputeId?.trim();
        if (disputeId) {
          const outcome: RailResolutionOutcome = event.type === 'dispute.won' ? 'won' : event.type === 'dispute.lost' ? 'lost' : 'closed';
          const amountExplicit = event.amount !== undefined;
          const assetId = event.assetId ?? payment.currency;
          try {
            await svc.withChargebackOutcomeLock(disputeId, async () => {
              const current = await svc.disputeCases.get(disputeId);
              const amount = event.amount !== undefined ? formatAmount(event.amount) : current ? current.amount : payment.amount;
              if (current && isTerminalDisputeStatus(current.status) && railOutcomeConflicts(current.status, outcome)) {
                await recordDisputeOutcomeConflict(svc.sql, {
                  merchantId: payment.merchant_id,
                  disputeId,
                  railEventId: deliveryKey,
                  railId: adapter.id,
                  storedStatus: current.status,
                  outcome,
                });
              } else {
                let booked: ChargebackLedgerEffect;
                try {
                  booked = await svc.bookDisputeResolution({
                    disputeId,
                    paymentId: payment.id,
                    merchantId: payment.merchant_id,
                    amount,
                    assetId,
                    outcome,
                    amountExplicit,
                  });
                } catch (err) {
                  if (!(err instanceof PayError) || err.code !== 'pay.chargeback_plan_conflict') throw err;
                  await svc.recordChargebackPlanConflict({
                    merchantId: payment.merchant_id,
                    disputeId,
                    paymentId: payment.id,
                    amount,
                    assetId,
                    reasonCode: event.reasonCode ?? null,
                    railEventId: deliveryKey,
                    railId: adapter.id,
                    storedStatus: current?.status ?? 'open',
                    outcome,
                    evidenceDueBy: event.evidenceDueBy ?? null,
                  });
                  applied = true;
                  return;
                }
                if (!current) {
                  const txId = booked.openingTxId ?? booked.shortfallTxId ?? booked.wonTxId ?? booked.recoveredTxId;
                  await svc.disputeCases.open({
                    disputeId,
                    paymentId: payment.id,
                    merchantId: payment.merchant_id,
                    amount,
                    assetId,
                    reasonCode: event.reasonCode ?? null,
                    paymentMarkedDisputed: false,
                    ...(txId
                      ? { ledgerPost: { txId } }
                      : { ledgerRefuse: refuseChargebackNothingToReverse({ disputeId, paymentId: payment.id }) }),
                  });
                }
                if (payment.status === 'settled' || payment.status === 'captured') {
                  await svc.markDisputed(payment.id, {
                    disputeId,
                    reasonCode: event.reasonCode ?? null,
                    ledgerWire: booked.openingTxId || booked.shortfallTxId ? 'posted' : 'refused',
                    ledgerTxId: booked.openingTxId ?? booked.shortfallTxId,
                  });
                }
                await svc.disputeCases.applyRailResolution({
                  disputeId,
                  railEventId: deliveryKey,
                  outcome,
                });
                if (outcome === 'won') await svc.restoreAfterWonDispute(payment.id, disputeId);
              }
              await recordRailDisputeDeadline(svc.sql, {
                merchantId: payment.merchant_id,
                disputeId,
                evidenceDueBy: event.evidenceDueBy ?? null,
                railEventId: deliveryKey,
              });
              applied = true;
            });
          } catch (err) {
            if (!(err instanceof DisputeCaseError) || err.code !== 'pay.dispute_closed') throw err;
            const current = await svc.disputeCases.get(disputeId);
            if (!current || !isTerminalDisputeStatus(current.status)) throw err;
            if (railOutcomeConflicts(current.status, outcome)) {
              await recordDisputeOutcomeConflict(svc.sql, {
                merchantId: payment.merchant_id,
                disputeId,
                railEventId: deliveryKey,
                railId: adapter.id,
                storedStatus: current.status,
                outcome,
              });
            }
            applied = true;
          }
        }
        break;
      }
    }

  const claimed = await svc.sql<Array<{ id: string }>>`
    INSERT INTO pay.payment_events (payment_id, event, payload, rail_event_id)
    VALUES (
      ${payment.id}, ${`webhook.${event.type}`},
      ${svc.sql.json(markerPayloadOf(event))},
      ${deliveryKey}
    )
    ON CONFLICT ("rail_event_id") WHERE "rail_event_id" IS NOT NULL DO NOTHING
    RETURNING id
  `;
  if (claimed.length === 0) {
    const winner = await markerOf(svc.sql, deliveryKey);
    if (winner && !sameDelivery(winner, facts)) {
      await recordWebhookEventConflict(svc.sql, {
        railId: adapter.id,
        railEventId: deliveryKey,
        merchantId: payment.merchant_id,
        stored: winner,
        incoming: facts,
      });
    }
  }

  return {
    railId: adapter.id,
    eventId: event.eventId,
    type: event.type,
    duplicate: claimed.length === 0,
    paymentId: payment.id,
    applied,
  };
}

function stillPending(adapter: RailAdapter, event: RailEvent, paymentId: string): WebhookOutcome {
  return { railId: adapter.id, eventId: event.eventId, type: event.type, duplicate: false, paymentId, applied: false };
}

export async function markFailed(svc: PayServiceInternal, paymentId: string, failureCode: string): Promise<void> {
  const view = await transaction(
    svc.sql,
    async (tx) => {
      const row = await lockPayment(tx, paymentId);
      if (row.status !== 'created' && row.status !== 'authorized') return null;
      await appendEvent(tx, row.id, 'failed', { failureCode });
      await tx`UPDATE pay.payments SET status = 'failed', updated_at = now() WHERE id = ${row.id}`;
      return svc.view(tx, { ...row, status: 'failed' });
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
  if (view) svc.notifyPaymentEvent('payment.failed', view);
}

export async function markDisputed(
  svc: PayServiceInternal,
  paymentId: string,
  meta: {
    disputeId: string;
    reasonCode?: string | null;
    ledgerWire?: 'posted' | 'refused';
    ledgerTxId?: string | null;
  },
): Promise<PaymentView> {
  const ledgerWire = meta.ledgerWire ?? 'refused';
  return transaction(
    svc.sql,
    async (tx) => {
      const row = await lockPayment(tx, paymentId);
      if (row.status === 'disputed') return svc.view(tx, row);
      await appendEvent(tx, row.id, 'disputed', {
        disputeId: meta.disputeId,
        reasonCode: meta.reasonCode ?? null,
        ledgerWire,
        ledgerTxId: meta.ledgerTxId ?? null,
        ledgerSocket: ledgerWire === 'posted' ? null : 'socket.pay-chargeback-ledger-wire',
      });
      return svc.view(tx, await movePayment(tx, row, 'disputed'));
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
}

export async function markDisputedIfLive(
  svc: PayServiceInternal,
  paymentId: string,
  meta: Parameters<PayService['markDisputed']>[1],
): Promise<boolean> {
  const [row] = await svc.sql<Array<{ status: PaymentStatus }>>`SELECT status FROM pay.payments WHERE id = ${paymentId}`;
  if (!row || (row.status !== 'captured' && row.status !== 'settled')) return false;
  try {
    await svc.markDisputed(paymentId, meta);
    return true;
  } catch (err) {
    if (err instanceof PayError && err.code === 'pay.invalid_transition') return false;
    throw err;
  }
}

export async function restoreAfterWonDispute(svc: PayServiceInternal, paymentId: string, disputeId: string): Promise<void> {
  const allWon = async () => {
    const cases = await svc.disputeCases.listForPayment(paymentId);
    return cases.length > 0 && cases.every((c) => c.status === 'won');
  };
  if (!(await allWon())) return;
  const restored = await transaction(
    svc.sql,
    async (tx) => {
      const row = await lockPayment(tx, paymentId);
      if (row.status !== 'disputed') return false;
      const settled = await tx<Array<{ ok: number }>>`
        SELECT 1 AS ok FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'settled' LIMIT 1
      `;
      const next: PaymentStatus = settled.length > 0 ? 'settled' : 'captured';
      await appendEvent(tx, row.id, 'dispute.restored', { disputeId, status: next });
      const restoredRow = await movePayment(tx, row, next);
      const totals = await totalsFor(tx, row.id);
      if (totals.captured > 0n && totals.refunded >= totals.captured) await movePayment(tx, restoredRow, 'refunded');
      return true;
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
  if (restored && !(await allWon())) await svc.markDisputed(paymentId, { disputeId });
}
