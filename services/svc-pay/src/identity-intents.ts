import type { IdentityOperationDecisionPort, IdentityOperationIntent } from '@intafaced/contracts';
import { canonicalIdentityOperationIntent } from '@intafaced/contracts/operation-identity-client';
import { identityOperationDecisionSchema, identityOperationIntentSchema } from '@intafaced/contracts/operation-identity-decisions';
import type { Queryable } from '@intafaced/db';

// A merchant freeze first settles every payment and payout that identity was still asked about, so none slips past it.

export class IdentityIntentError extends Error {
  constructor(readonly code: 'pay.identity_admission_unavailable' | 'pay.identity_admission_conflict') {
    super(code);
  }
}

function stable(value: unknown): string {
  return canonicalIdentityOperationIntent(value === undefined ? null : JSON.parse(JSON.stringify(value)));
}

function verifiedDecision(intent: IdentityOperationIntent, raw: unknown) {
  const decision = identityOperationDecisionSchema.parse(raw);
  if (decision.status === 'unavailable') throw new IdentityIntentError('pay.identity_admission_unavailable');
  if (decision.status === 'conflict' || stable(decision.intent) !== stable(intent))
    throw new IdentityIntentError('pay.identity_admission_conflict');
  return decision;
}

async function drainPendingPayoutIdentityIntents(
  tx: Queryable,
  merchantId: string,
  identity: IdentityOperationDecisionPort,
): Promise<void> {
  const rows = await tx<
    Array<{ id: string; identity_intent: unknown }>
  >`SELECT a.* FROM pay.payout_admissions a WHERE a.merchant_id=${merchantId} AND a.identity_intent IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pay.payout_outcomes o WHERE o.admission_id=a.id AND o.kind IN('identity_granted','identity_cancelled'))`;
  for (const record of rows) {
    const intent = identityOperationIntentSchema.parse(record.identity_intent);
    const decision = verifiedDecision(intent, await identity.decide({ mode: 'resolve_or_cancel', intent }));
    await tx`INSERT INTO pay.payout_outcomes(admission_id,kind,payload) VALUES(${record.id},${decision.status === 'granted' ? 'identity_granted' : 'identity_cancelled'},${tx.json(decision)}) ON CONFLICT DO NOTHING`;
  }
}

async function drainPendingPaymentIdentityIntents(
  tx: Queryable,
  merchantId: string,
  identity: IdentityOperationDecisionPort,
): Promise<void> {
  const rows =
    await tx`SELECT a.business_id,a.intent FROM pay.payment_admissions a WHERE a.merchant_id=${merchantId} AND NOT EXISTS(SELECT 1 FROM pay.payment_admission_outcomes o WHERE o.business_id=a.business_id AND o.kind IN('identity_granted','identity_cancelled'))`;
  for (const row of rows) {
    const intent = identityOperationIntentSchema.parse(row.intent);
    const decision = verifiedDecision(intent, await identity.decide({ mode: 'resolve_or_cancel', intent }));
    await tx`INSERT INTO pay.payment_admission_outcomes(business_id,kind,payload) VALUES(${row.business_id},${decision.status === 'granted' ? 'identity_granted' : 'identity_cancelled'},${tx.json(decision)}) ON CONFLICT DO NOTHING`;
  }
}

export async function drainPendingIdentityIntents(
  tx: Queryable,
  merchantId: string,
  identity: IdentityOperationDecisionPort,
): Promise<void> {
  await drainPendingPayoutIdentityIntents(tx, merchantId, identity);
  await drainPendingPaymentIdentityIntents(tx, merchantId, identity);
}

export async function pendingIdentityIntentCount(tx: Queryable, merchantId: string): Promise<number> {
  const [row] = await tx`SELECT (
    (SELECT count(*) FROM pay.payout_admissions a WHERE a.merchant_id=${merchantId} AND a.identity_intent IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pay.payout_outcomes o WHERE o.admission_id=a.id AND o.kind IN('identity_granted','identity_cancelled'))) +
    (SELECT count(*) FROM pay.payment_admissions a WHERE a.merchant_id=${merchantId} AND NOT EXISTS(SELECT 1 FROM pay.payment_admission_outcomes o WHERE o.business_id=a.business_id AND o.kind IN('identity_granted','identity_cancelled')))
  )::int AS pending`;
  return Number(row?.pending ?? 0);
}
