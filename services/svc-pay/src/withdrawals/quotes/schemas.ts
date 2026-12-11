import { z } from 'zod';
import type { ProcedureInput } from '@intafaced/contracts/procedure';
import type { PAY_WITHDRAWAL_QUOTE } from '@intafaced/contracts/pay-withdrawal-procedures';

const assetId = z.string().regex(/^[A-Za-z0-9._-]{1,32}$/);
const quoteRef = z.string().regex(/^[A-Za-z0-9:_.-]{1,64}$/);
const clientRef = z.string().min(1).max(64);

const FEE_MODES = ['on_top', 'deducted'] as const;
export type FeeMode = (typeof FEE_MODES)[number];

export type QuoteInput = ProcedureInput<typeof PAY_WITHDRAWAL_QUOTE>;

const acceptInputSchema = z.object({ quoteRef, clientRef }).strict();
export type AcceptInput = z.infer<typeof acceptInputSchema>;

export const setPolicyInputSchema = z.object({ feeMode: z.enum(FEE_MODES), ttlSeconds: z.number().int().min(1).max(86_400) }).strict();
export type SetPolicyInput = z.infer<typeof setPolicyInputSchema>;

export const listInputSchema = z
  .object({ userId: z.string().guid().optional(), assetId: assetId.optional(), limit: z.number().int().min(1).max(200) })
  .strict();
export type ListInput = z.infer<typeof listInputSchema>;

const FEE_KINDS = ['network'] as const;

const quoteViewSchema = z.object({
  quoteRef: z.string(),
  assetId: z.string(),
  networkId: z.string(),
  amount: z.string(),
  feeMode: z.enum(FEE_MODES),
  fees: z.array(z.object({ kind: z.enum(FEE_KINDS), amount: z.string() })),
  feeTotal: z.string(),
  netAmount: z.string(),
  totalDebit: z.string(),
  feeSource: z.string(),
  quotedAt: z.string().datetime({ offset: true }),
  expiresAt: z.string().datetime({ offset: true }),
  expired: z.boolean(),
  acceptedBy: z.string().nullable(),
});
export type QuoteView = z.infer<typeof quoteViewSchema>;

export const policyViewSchema = z.object({
  feeMode: z.enum(FEE_MODES).nullable(),
  ttlSeconds: z.number().int().nullable(),
  setBy: z.string().nullable(),
  setAt: z.string().datetime({ offset: true }).nullable(),
});
export type PolicyView = z.infer<typeof policyViewSchema>;

export const adminQuoteViewSchema = quoteViewSchema.extend({ userId: z.string().guid() });
export type AdminQuoteView = z.infer<typeof adminQuoteViewSchema>;
