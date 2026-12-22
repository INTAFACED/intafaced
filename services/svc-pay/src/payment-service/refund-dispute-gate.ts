import type { Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { z } from 'zod';
import { writeAudit } from '../control/audit.js';
import type { DisputeCase } from '../fraud/dispute-case.js';
import { PayError } from './internal.js';

export type DisputeCaseState = Pick<DisputeCase, 'disputeId' | 'status'>;

export const REFUND_RETURNED_INTO_DISPUTE_KIND = 'pay.refund_returned_into_dispute';

const DisputeEventRow = z.object({
  seq: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative(), z.bigint().nonnegative()]).transform((v) => BigInt(v)),
  event: z.enum(['refund.posted', 'chargeback.opening_planned', 'chargeback.opening_plan_voided', 'chargeback.ledger_effect']),
  payload: z.record(z.string(), z.unknown()).nullish(),
});

interface LivePlan {
  disputeId: string;
  seq: bigint;
  fromClearing: Amount;
  fromMerchantBalance: Amount;
  shortfall: Amount;
}

function text(payload: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = payload?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function amountOf(payload: Record<string, unknown> | null | undefined, key: string): Amount {
  const raw = text(payload, key);
  if (raw === null) return 0n;
  try {
    return parseAmount(raw);
  } catch {
    return 0n;
  }
}

interface DisputeEventState {
  livePlans: Map<string, LivePlan>;
  refundPostedSeq: Map<string, bigint>;
}

async function readDisputeEvents(sql: Queryable, paymentId: string): Promise<DisputeEventState> {
  const rows: readonly unknown[] = await sql`
    SELECT seq, event, payload
      FROM pay.payment_events
     WHERE payment_id = ${paymentId}
       AND event IN ('refund.posted', 'chargeback.opening_planned', 'chargeback.opening_plan_voided', 'chargeback.ledger_effect')
     ORDER BY seq ASC
  `;
  const livePlans = new Map<string, LivePlan>();
  const refundPostedSeq = new Map<string, bigint>();
  for (const raw of rows) {
    const parsed = DisputeEventRow.safeParse(raw);
    if (!parsed.success) continue;
    const { seq, event, payload } = parsed.data;
    if (event === 'refund.posted') {
      const refundId = text(payload, 'refundId');
      if (refundId && !refundPostedSeq.has(refundId)) refundPostedSeq.set(refundId, seq);
      continue;
    }
    const disputeId = text(payload, 'disputeId');
    if (!disputeId) continue;
    switch (event) {
      case 'chargeback.opening_planned': {
        const prior = livePlans.get(disputeId);
        livePlans.set(disputeId, {
          disputeId,
          seq: prior?.seq ?? seq,
          fromClearing: amountOf(payload, 'fromClearing'),
          fromMerchantBalance: amountOf(payload, 'fromMerchantBalance'),
          shortfall: amountOf(payload, 'shortfall'),
        });
        break;
      }
      case 'chargeback.opening_plan_voided':
        livePlans.delete(disputeId);
        break;
      case 'chargeback.ledger_effect':
        if (text(payload, 'wonTxId') || text(payload, 'recoveredTxId')) livePlans.delete(disputeId);
        break;
      default: {
        const unhandled: never = event;
        throw new Error(`unhandled ${String(unhandled)}`);
      }
    }
  }
  return { livePlans, refundPostedSeq };
}

export async function liveDisputeOnPayment(sql: Queryable, cases: readonly DisputeCaseState[], paymentId: string): Promise<string | null> {
  for (const c of cases) {
    if (c.status !== 'won') return c.disputeId;
  }
  const won = new Set(cases.map((c) => c.disputeId));
  const { livePlans } = await readDisputeEvents(sql, paymentId);
  for (const plan of livePlans.values()) {
    if (!won.has(plan.disputeId)) return plan.disputeId;
  }
  return null;
}

export async function refuseRefundWhileDisputed(
  sql: Queryable,
  disputeCases: { listForPayment(paymentId: string): Promise<readonly DisputeCaseState[]> | readonly DisputeCaseState[] },
  paymentId: string,
): Promise<void> {
  const cases = await disputeCases.listForPayment(paymentId);
  const disputeId = await liveDisputeOnPayment(sql, cases, paymentId);
  if (disputeId === null) return;
  throw new PayError(
    `Payment ${paymentId} has dispute ${disputeId} that is not won; a refund now would pay the payer twice. Nothing was moved.`,
    'pay.refund_disputed',
    { paymentId, disputeId },
  );
}

export async function recordRefundReturnedIntoDispute(
  tx: Queryable,
  input: { paymentId: string; merchantId: string; railId: string; refundId: string; amount: Amount },
): Promise<Array<{ disputeId: string }>> {
  const { livePlans, refundPostedSeq } = await readDisputeEvents(tx, input.paymentId);
  const postedAt = refundPostedSeq.get(input.refundId);
  if (postedAt === undefined) return [];
  const recorded: Array<{ disputeId: string }> = [];
  for (const plan of livePlans.values()) {
    if (plan.seq <= postedAt) continue;
    const paidOutsideClearing = plan.fromMerchantBalance + plan.shortfall;
    if (paidOutsideClearing <= 0n) continue;
    await writeAudit(tx, {
      scope: 'merchant',
      scopeId: input.merchantId,
      merchantId: input.merchantId,
      kind: REFUND_RETURNED_INTO_DISPUTE_KIND,
      outcome: 'break',
      actorId: `rail:${input.railId}`,
      reason:
        'a refund that was in flight when this dispute was planned came back; its money is in clearing while the merchant balance or the insurance fund paid the chargeback. No value moved; a person decides the correction.',
      before: {
        fromClearing: formatAmount(plan.fromClearing),
        fromMerchantBalance: formatAmount(plan.fromMerchantBalance),
        shortfall: formatAmount(plan.shortfall),
      },
      after: {
        paymentId: input.paymentId,
        disputeId: plan.disputeId,
        refundId: input.refundId,
        returned: formatAmount(input.amount),
        owedBack: formatAmount(input.amount < paidOutsideClearing ? input.amount : paidOutsideClearing),
      },
    });
    recorded.push({ disputeId: plan.disputeId });
  }
  return recorded;
}
