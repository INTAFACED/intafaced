import { z } from 'zod';
import { limit, id, listInputSchema, APPROVAL_STATUSES, requestViewSchema, decideInputSchema } from '@intafaced/contracts/pay-call-schemas';

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');
const assetId = z.string().min(1).max(32);
const networkId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const quoteRef = z.string().regex(/^[A-Za-z0-9:_.-]{1,64}$/);

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const proposeInputSchema = z
  .object({
    assetId,
    amount,
    railId: z.string().min(1),
    destination: z.object({ kind: z.string().min(1), ref: z.string().min(1) }).strict(),
    clientRef: z.string().min(1).max(64),
    networkId: networkId.optional(),
    quoteRef: quoteRef.optional(),
  })
  .strict();
export type ProposeInput = z.infer<typeof proposeInputSchema>;

export type ListInput = z.infer<typeof listInputSchema>;
export const listForTeamInputSchema = z
  .object({
    teamAccountId: id,
    status: z.enum(APPROVAL_STATUSES).optional(),
    limit: limit.optional(),
    after: id.optional(),
  })
  .strict();
export type ListForTeamInput = z.infer<typeof listForTeamInputSchema>;

export const setPolicyInputSchema = z
  .object({
    userId: id,
    assetId,
    active: z.boolean(),
    teamAccountId: id,
    requiredApprovals: z.number().int().min(1).max(100),
    threshold: amount.refine((v) => /[1-9]/.test(v), 'a threshold is positive'),
    windowSeconds: z.number().int().min(1).max(31_536_000),
    expirySeconds: z.number().int().min(1).max(31_536_000),
    holdAtSubmit: z.boolean(),
  })
  .strict();
export type SetPolicyInput = z.infer<typeof setPolicyInputSchema>;
export const policyQueryInputSchema = z.object({ userId: id, assetId }).strict();

export const policyViewSchema = z.object({
  userId: id,
  assetId: z.string(),
  active: z.boolean(),
  teamAccountId: id,
  requiredApprovals: z.number().int(),
  threshold: z.string(),
  windowSeconds: z.number().int(),
  expirySeconds: z.number().int(),
  holdAtSubmit: z.boolean(),
  setBy: z.string(),
  setAt: z.string().datetime({ offset: true }),
});
export type PolicyView = z.infer<typeof policyViewSchema>;

export type RequestView = z.infer<typeof requestViewSchema>;

export const settleResultSchema = z.object({
  expired: z.number().int(),
  released: z.number().int(),
  resumed: z.number().int(),
  failures: z.array(z.object({ requestId: id, code: z.string() })),
});
export type SettleResult = z.infer<typeof settleResultSchema>;
export { requestViewSchema, decideInputSchema };
