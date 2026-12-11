import { z } from 'zod';
import { PAY_WITHDRAWAL_RETURN_REASONS } from '@intafaced/contracts/pay-money-room';

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');
const withdrawalId = z.string().guid();
const returnRef = z.string().regex(/^[A-Za-z0-9:_.-]{1,128}$/, "a return reference is the caller's own business key");
const reason = z.string().trim().min(1).max(500);
const limit = z.number().int().min(1).max(200);

export const RETURN_BLOCKER = 'withdrawal_return.second_founder_required';

const RETURN_REASON_CODES = PAY_WITHDRAWAL_RETURN_REASONS;
export type ReturnReasonCode = (typeof RETURN_REASON_CODES)[number];
const reasonCode = z.enum(RETURN_REASON_CODES);

export const recordInputSchema = z.object({ withdrawalId, returnRef, amount, reason, reasonCode }).strict();
export type RecordInput = z.infer<typeof recordInputSchema>;

export const getInputSchema = z.object({ withdrawalId }).strict();
export const listInputSchema = z.object({ limit, after: withdrawalId.optional() }).strict();
export type ListInput = z.infer<typeof listInputSchema>;

export const recreditInputSchema = z.object({ withdrawalId, reason }).strict();
export type RecreditInput = z.infer<typeof recreditInputSchema>;

export const returnViewSchema = z.object({
  withdrawalId,
  returnRef: z.string(),
  userId: z.string().guid(),
  assetId: z.string(),
  amount: z.string(),
  reason: z.string(),
  reasonCode: reasonCode.nullable(),
  state: z.enum(['parked', 'crediting', 'credited']),
  blocker: z.string().nullable(),
  recordedBy: z.string(),
  recordedAt: z.string().datetime({ offset: true }),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().datetime({ offset: true }).nullable(),
  ledgerTxId: z.string().nullable(),
  creditedAt: z.string().datetime({ offset: true }).nullable(),
});
export type ReturnView = z.infer<typeof returnViewSchema>;
