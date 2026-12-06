/**
 * What the customer app's `features/pay/schemas.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { amount, asset } from './pay-merchant-ops-procedures.js';

export const id = z.string().guid();
export const positiveAmount = amount.refine((v) => /[1-9]/.test(v), 'Enter an amount greater than zero');
export const sendInput = z.object({
  transferId: z.string().min(8).max(64),
  fromSpaceId: id,
  toUserId: z.string().min(1).max(64),
  amount: positiveAmount,
  /** Shown to the recipient as well as the sender. Omitted means no note. */
  note: z.string().min(1).max(140).optional(),
  /** The open payment request this send settles; its transfer id is then `request:<requestId>`. */
  requestId: id.optional(),
  /** The single-use fresh confirmation for exactly this send, when the bank's money-out rule asks for one. */
  stepUpApprovalId: z.string().min(1).max(64).optional(),
});
/**
 * A send's answer: the ledger transaction of a send on the custodial layer, or the partner bank's move of a send it holds
 * the money for (J-pay-01 #5), exactly one of them. Read as `ledgerTxId`, the payment's reference the receipt names.
 */
export const sendOutput = z
  .object({
    ledgerTxId: z.string().min(1).nullable(),
    partnerMove: z
      .object({ id: z.string().min(1) })
      .nullable()
      .optional(),
    amount,
  })
  .refine((data) => (data.ledgerTxId === null) !== (data.partnerMove == null), 'A send names one ledger transaction or one partner move')
  .transform((data, ctx) => {
    const ledgerTxId = data.ledgerTxId ?? data.partnerMove?.id;
    if (ledgerTxId === undefined) {
      ctx.addIssue({ code: 'custom', message: 'A send names one ledger transaction or one partner move' });
      return z.NEVER;
    }
    return { ledgerTxId, amount: data.amount };
  });
export const merchantSchema = z.object({
  id,
  userId: id,
  mode: z.enum(['gateway', 'psp', 'payfac']),
  status: z.enum(['pending', 'active', 'suspended', 'closed']),
  kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
  kybRef: z.string().nullable(),
  feeBps: z.number().nullable(),
  starterFee: z
    .object({ bps: z.number().int().min(0).max(10_000), source: z.literal('local_test') })
    .nullable()
    .optional(),
});
export const linkSchema = z.object({
  id,
  prefix: z.string(),
  label: z.string(),
  amount: amount.nullable(),
  currency: z.string().nullable(),
  active: z.boolean(),
  expiresAt: z.string().nullable(),
  maxUses: z.number().int().nullable(),
  uses: z.number().int(),
  createdAt: z.string(),
});
export const newLinkSchema = z.object({
  id,
  token: z.string(),
  prefix: z.string(),
  label: z.string(),
  expiresAt: z.string().datetime({ offset: true }),
  maxUses: z.number().int().nullable(),
  /** The service's own checkout address: a path from its public base, or a full web address. Older services omit it. */
  checkoutUrl: z.string().min(1).max(2048).nullish(),
});
export const resolvedLinkSchema = z.object({
  id,
  merchantId: id,
  profileId: id.nullable(),
  label: z.string(),
  amount: amount.nullable(),
  currency: z.string().nullable(),
  expiresAt: z.string().nullable(),
  remainingUses: z.number().int().nullable(),
  checkoutConfig: z.record(z.string(), z.unknown()),
});
export const checkoutSchema = z.object({
  id,
  status: z.enum(['open', 'completed', 'expired', 'cancelled']),
  label: z.string(),
  amount,
  currency: asset,
  method: z.string(),
  expiresAt: z.string().datetime({ offset: true }),
  instruction: z.object({ reference: z.string(), amount, currency: asset }).nullable(),
});
export const paymentSchema = z.object({
  id,
  customerRef: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  merchantId: id,
  profileId: id.nullable(),
  amount,
  assetId: asset,
  method: z.string(),
  railAdapter: z.string(),
  railRef: z.string().nullable(),
  status: z.enum(['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed']),
  capturedAmount: amount,
  refundedAmount: amount,
  createdAt: z.string().datetime({ offset: true }),
});
/**
 * Event times as Zod 3 read them: any two-digit offset, colon optional. Zod 4's
 * datetime refuses `+24:00` or `+0530`, and one such row would fail the whole
 * history read; the row parses here and the renderer leaves it unresolved.
 */
export const eventTs = z
  .string()
  .regex(
    /^((\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\d|3[01])|(0[469]|11)-(0[1-9]|[12]\d|30)|(02)-(0[1-9]|1\d|2[0-8])))T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|([+-]\d{2}:?\d{2}))$/,
    'Invalid ISO datetime',
  );
export const paymentEventOwnerSchema = z.object({
  id,
  event: z.string(),
  payload: z.record(z.string(), z.unknown()),
  railEventId: z.string().nullable(),
  ts: eventTs,
});
/** Team reads. Amount and a catalog failure. No raw payload. */
export const paymentEventTeamSchema = z
  .object({
    id,
    event: z.string(),
    ts: eventTs,
    amount: amount.nullable(),
    assetId: asset.nullable(),
    failure: z.object({ code: z.string(), message: z.string() }).strict().nullable(),
  })
  .strict();
export const settlementSchema = z.object({
  id,
  merchantId: id,
  window: z.string(),
  assetId: asset,
  gross: amount,
  fees: amount,
  net: amount,
  payoutMethod: z.string().nullable(),
  payoutRef: z.string().nullable(),
  status: z.enum(['pending', 'posted', 'paid_out', 'failed']),
});
export const mandateSchema = z.object({
  id,
  merchantId: id,
  customerId: z.string(),
  assetId: asset,
  amount,
  ceiling: amount.nullable(),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  railAdapter: z.string().nullable(),
  railMandateRef: z.string().nullable(),
  status: z.enum(['active', 'cancelled', 'expired']),
  cancelledAt: z.string().nullable(),
  createdAt: z.string(),
});
export const subscriptionSchema = z.object({
  id,
  mandateId: id,
  merchantId: id,
  customerId: z.string(),
  nextRunAt: z.string(),
  status: z.enum(['active', 'paused', 'cancelled', 'completed']),
  cancelledAt: z.string().nullable(),
  path: z.string(),
  createdAt: z.string(),
  anchorAt: z.string().nullable(),
  anchorOccurrence: z.number().int(),
  pausedAt: z.string().nullable(),
  resumedAt: z.string().nullable(),
  stalledAt: z.string().nullable(),
  stallReason: z.enum(['operator_pause', 'runner_outage', 'arrears', 'fee_unpublished', 'window_exhausted', 'due_pass_fault']).nullable(),
  /** The catalogue price it was started on; absent or null when it was started from a mandate alone. */
  priceId: id.nullish(),
});
export const executionSchema = z.object({
  id,
  subscriptionId: id,
  occurrence: z.number().int(),
  amount,
  status: z.enum(['pending', 'invoiced', 'settled', 'rejected', 'skipped']),
  paymentId: id.nullable(),
  rejectionCode: z.string().nullable(),
  attemptedAt: z.string(),
  settledAt: z.string().nullable(),
  createdAt: z.string(),
  notifyStatus: z.enum(['attempted', 'skipped_unwired', 'failed']).nullable(),
  notifyCode: z.string().nullable(),
});
export const subscriptionPostureSchema = z.object({
  paths: z.array(
    z.object({
      path: z.enum(['crypto_invoice', 'card']),
      charge: z.enum(['open_crypto_invoice', 'refuse']),
      opensMoney: z.boolean(),
      posture: z.string(),
    }),
  ),
  preChargeNotify: z.object({ status: z.literal('unwired'), notified: z.literal(false), merchantReadable: z.string() }),
  card: z.object({ status: z.literal('refuse_closed'), code: z.literal('pay.mandate_rail_absent') }),
});
export const webhookSchema = z.object({
  id,
  merchantId: id,
  url: z.string(),
  status: z.enum(['active', 'disabled']),
  disabledReason: z.string().nullable(),
  consecutiveFailures: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const webhookDeliverySchema = z.object({
  id,
  endpointId: id,
  merchantId: id,
  eventId: z.string(),
  eventType: z.string(),
  status: z.enum(['pending', 'delivered', 'failed', 'dead', 'unknown']),
  attempts: z.number().int(),
  nextAttemptAt: z.string(),
  lastStatusCode: z.number().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
});
/** A subscription create as the portal sends it (`subscription.create`): the mandate, a named charge path, a catalogue price. */
export const subscriptionCreateInputSchema = z.object({
  mandateId: id,
  path: z.enum(['crypto_invoice', 'card', 'card_mandate']),
  priceId: id.optional(),
});
/** A refund as the merchant sends it (`payment.refund`): an amount above zero, under the caller's own refund id. */
export const refundInputSchema = z.object({ paymentId: id, amount: positiveAmount, refundId: z.string().min(1).max(200) });
/** A payment link as the portal asks for one (`merchant.createLink`). */
export const linkCreateInputSchema = z.object({
  merchantId: id,
  label: z.string().min(1).max(120),
  amount: positiveAmount.optional(),
  currency: asset.optional(),
  profileId: id.optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
});
/** One settlement window run for one asset (`settlement.run`). */
export const settlementRunInputSchema = z.object({ merchantId: id, window: z.string().min(1), assetId: asset });
/** A settlement paid out on a rail to the account's saved destination (`settlement.payout`). */
export const settlementPayoutInputSchema = z.object({ settlementId: id, railId: z.string().min(1) });
/** A webhook endpoint's answer once it is turned off. */
export const webhookDisabledSchema = z.object({ disabled: z.boolean() });
/** What a checkout opens with: the link's token, the payer's country and method, and the amount or asset a link leaves open. */
export const checkoutOpenInputSchema = z.object({
  token: z.string().min(8).max(200),
  geoCountry: z.string().length(2),
  method: z.enum(['card', 'crypto']),
  amount: positiveAmount.optional(),
  assetId: asset.optional(),
});
