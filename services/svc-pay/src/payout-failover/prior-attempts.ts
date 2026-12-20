import type { Sql } from 'postgres';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { PayoutRailStatus, RailAdapter } from '../rails/rail-adapter.js';
import { PayGuardRefusal, type PartialPayGuards, type PayoutAdmitContext } from '../seams/guards.js';
import { readDispatchedKey } from '../payout-dispatch.js';

// The failure code the payout reconciler writes when it reverses a dispatched payout because the rail's status query
// said the original key was not sent. Every other reversal follows a refusal the rail gave to the send itself.
export const STATUS_QUERY_NOT_SENT = 'rail.not_sent';

export type PayoutFailoverRefusalCode = 'pay.guard_payout_prior_attempt_sent' | 'pay.guard_payout_prior_attempt_unconfirmed';

export type PriorAttemptBlocker =
  | 'rails_unwired'
  | 'rail_unregistered'
  | 'rail_has_no_status_query'
  | 'no_dispatched_key'
  | 'status_query_failed'
  | 'status_unknown'
  | 'reverted_not_final'
  | 'sent_without_reference';

export type PriorAttemptVerdict =
  | { readonly kind: 'cleared' }
  | { readonly kind: 'sent'; readonly railRef: string; readonly amount: Amount | null; readonly assetId: string | null }
  | { readonly kind: 'unconfirmed'; readonly blocker: PriorAttemptBlocker };

export interface PayoutStatusRails {
  has(railId: string): boolean;
  get(railId: string): Pick<RailAdapter, 'queryPayout'>;
}

export interface PriorNotSentAttempt {
  readonly admissionId: string;
  readonly attempt: number;
  readonly railId: string;
  readonly idempotencyKey: string | null;
  readonly lateSendRecorded: boolean;
}

// What the rail's answer now means for an attempt that was reversed on an earlier "not sent". Only a fresh "not sent"
// or a final chain revert clears it; anything the rail cannot say keeps the next attempt out.
export function judgePriorAttempt(status: PayoutRailStatus): PriorAttemptVerdict {
  switch (status.status) {
    case 'not_sent':
      return { kind: 'cleared' };
    case 'reverted':
      return status.final ? { kind: 'cleared' } : { kind: 'unconfirmed', blocker: 'reverted_not_final' };
    case 'sent':
      return status.railRef.trim()
        ? { kind: 'sent', railRef: status.railRef, amount: status.amount, assetId: status.assetId }
        : { kind: 'unconfirmed', blocker: 'sent_without_reference' };
    default:
      return { kind: 'unconfirmed', blocker: 'status_unknown' };
  }
}

export async function askRailAgain(rails: PayoutStatusRails | undefined, prior: PriorNotSentAttempt): Promise<PriorAttemptVerdict> {
  if (!rails) return { kind: 'unconfirmed', blocker: 'rails_unwired' };
  if (!prior.idempotencyKey) return { kind: 'unconfirmed', blocker: 'no_dispatched_key' };
  if (!rails.has(prior.railId)) return { kind: 'unconfirmed', blocker: 'rail_unregistered' };
  const adapter = rails.get(prior.railId);
  if (typeof adapter.queryPayout !== 'function') return { kind: 'unconfirmed', blocker: 'rail_has_no_status_query' };
  let status: PayoutRailStatus;
  try {
    status = await adapter.queryPayout(prior.idempotencyKey);
  } catch {
    return { kind: 'unconfirmed', blocker: 'status_query_failed' };
  }
  return judgePriorAttempt(status);
}

export async function readPriorNotSentAttempts(tx: Sql, settlementId: string, attempt: number): Promise<PriorNotSentAttempt[]> {
  const rows = await tx<Array<{ admission_id: string; attempt: number; rail_id: string; dispatched: unknown; late_send: boolean }>>`
    SELECT a.id::text AS admission_id, a.attempt, a.rail_id, d.payload AS dispatched,
           EXISTS (SELECT 1 FROM pay.payout_late_sends l WHERE l.admission_id = a.id) AS late_send
      FROM pay.payout_admissions a
      JOIN pay.payout_outcomes r ON r.admission_id = a.id AND r.kind = 'rail_refused'
      LEFT JOIN pay.payout_outcomes d ON d.admission_id = a.id AND d.kind = 'dispatched'
     WHERE a.settlement_id = ${settlementId}::uuid
       AND a.attempt < ${attempt}
       AND r.payload->>'failureCode' = ${STATUS_QUERY_NOT_SENT}
     ORDER BY a.attempt
  `;
  return rows.map((row) => ({
    admissionId: row.admission_id,
    attempt: Number(row.attempt),
    railId: row.rail_id,
    idempotencyKey: readDispatchedKey(row.dispatched),
    lateSendRecorded: row.late_send === true,
  }));
}

export async function recordLateSend(
  sql: Sql,
  input: { settlementId: string; prior: PriorNotSentAttempt; railRef: string; amount: Amount | null; assetId: string | null },
): Promise<void> {
  await sql`
    INSERT INTO pay.payout_late_sends (admission_id, settlement_id, attempt, rail_id, idempotency_key, rail_ref, amount, asset_id, found_by)
    VALUES (
      ${input.prior.admissionId}::uuid, ${input.settlementId}::uuid, ${input.prior.attempt}, ${input.prior.railId},
      ${input.prior.idempotencyKey ?? ''}, ${input.railRef},
      ${input.amount !== null && input.amount > 0n ? formatAmount(input.amount) : null}::numeric,
      ${input.assetId}, 'failover_guard'
    )
    ON CONFLICT (admission_id) DO NOTHING
  `;
}

function refusal(code: PayoutFailoverRefusalCode, ctx: PayoutAdmitContext, prior: PriorNotSentAttempt, blocker: string): PayGuardRefusal {
  return new PayGuardRefusal(code, code === 'pay.guard_payout_prior_attempt_sent' ? 'refused' : 'unavailable', {
    settlementId: ctx.settlementId,
    priorAttempt: String(prior.attempt),
    priorRailId: prior.railId,
    blocker,
  });
}

// A later payout attempt carries a new rail key, so the rail's own idempotency cannot stop the earlier key being sent
// as well. Before a later attempt is admitted (on the same rail or a failover rail), every earlier attempt that was
// reversed only because a status query said "not sent" is asked about again. Sent: refuse for good and keep the
// evidence. Unanswered: refuse until the earlier rail answers. The merchant's money stays in their proceeds meanwhile.
export function createPayoutFailoverGuards(deps: { sql: Sql; rails?: PayoutStatusRails }): PartialPayGuards {
  return {
    async beforePayoutAdmit(ctx) {
      if (ctx.attempt < 1) return;
      const prior = await readPriorNotSentAttempts(ctx.tx, ctx.settlementId, ctx.attempt);
      for (const attempt of prior) {
        if (attempt.lateSendRecorded) throw refusal('pay.guard_payout_prior_attempt_sent', ctx, attempt, 'late_send_recorded');
        const verdict = await askRailAgain(deps.rails, attempt);
        if (verdict.kind === 'cleared') continue;
        if (verdict.kind === 'unconfirmed') throw refusal('pay.guard_payout_prior_attempt_unconfirmed', ctx, attempt, verdict.blocker);
        const sent = refusal('pay.guard_payout_prior_attempt_sent', ctx, attempt, 'sent_after_reversal');
        sent.afterRollback = () =>
          recordLateSend(deps.sql, {
            settlementId: ctx.settlementId,
            prior: attempt,
            railRef: verdict.railRef,
            amount: verdict.amount,
            assetId: verdict.assetId,
          });
        throw sent;
      }
    },
  };
}
