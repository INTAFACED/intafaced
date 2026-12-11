import { z } from 'zod';

export const AGENTS_USAGE_PAYMENT_PATH = '/internal/agents/usage-payment' as const;

const decimal = z.string().regex(/^\d{1,30}(\.\d{1,18})?$/);
const asset = z.string().regex(/^[A-Z0-9]{2,16}$/);

export const agentsUsagePaymentRequestSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('read'),
      userId: z.string().uuid(),
      assetId: asset,
      businessId: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('collect'),
      userId: z.string().uuid(),
      assetId: asset,
      amount: decimal,
      chargeKey: z.string().regex(/^agent\.usage:[^\s]{1,160}$/),
      businessId: z.string().uuid().optional(),
    })
    .strict(),
]);
export type AgentsUsagePaymentRequest = z.infer<typeof agentsUsagePaymentRequestSchema>;

export const AGENTS_USAGE_PAYMENT_REFUSALS = [
  'insufficient_funds',
  'partner_unavailable',
  'reply_lost',
  'posting_frozen',
  'partner_stopped',
  'not_partner_held',
] as const;
export type AgentsUsagePaymentRefusal = (typeof AGENTS_USAGE_PAYMENT_REFUSALS)[number];

export const agentsUsagePaymentReadSchema = z.discriminatedUnion('heldBy', [
  z.object({ heldBy: z.literal('ledger') }).strict(),
  z.object({ heldBy: z.literal('none') }).strict(),
  z
    .object({
      heldBy: z.literal('partner'),
      label: z.string().min(1).max(64),
      available: decimal.nullable(),
      asOf: z.string().datetime().nullable(),
    })
    .strict(),
]);
export type AgentsUsagePaymentRead = z.infer<typeof agentsUsagePaymentReadSchema>;

export const agentsUsagePaymentCollectSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      paymentId: z.string().regex(/^[^\s:]{1,128}$/),
      partnerId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
      label: z.string().min(1).max(64),
      amount: decimal,
      paidAt: z.string().datetime(),
    })
    .strict(),
  z.object({ ok: z.literal(false), reason: z.enum(AGENTS_USAGE_PAYMENT_REFUSALS) }).strict(),
]);
export type AgentsUsagePaymentCollect = z.infer<typeof agentsUsagePaymentCollectSchema>;
