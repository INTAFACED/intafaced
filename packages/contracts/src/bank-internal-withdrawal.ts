import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import type { ServiceName } from './service-keys.js';

export const BANK_INTERNAL_WITHDRAWAL_PROCEDURE = 'transfers.settleWithdrawal' as const;

export const BANK_INTERNAL_WITHDRAWAL_CALLERS: readonly ServiceName[] = ['svc-pay'];

export const internalWithdrawalTransferId = (withdrawalId: string): string => `withdraw:${withdrawalId}`;

const decimal = z
  .string()
  .regex(/^\d+(\.\d{1,18})?$/, 'amounts are positive decimal strings with at most 18 decimal places')
  .refine((v) => /[1-9]/.test(v), 'must be greater than zero');

export const bankInternalWithdrawalInputSchema = z
  .object({
    transferId: z.string().regex(/^withdraw:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    fromUserId: z.string().min(1).max(128),
    toUserId: z.string().min(1).max(128),
    assetId: assetIdSchema.regex(/^[A-Za-z0-9]{1,16}$/),
    amount: decimal,
  })
  .strict()
  .refine((input) => input.fromUserId !== input.toUserId, { message: 'an internal withdrawal names two people', path: ['toUserId'] });
export type BankInternalWithdrawalInput = z.infer<typeof bankInternalWithdrawalInputSchema>;

export const bankInternalWithdrawalSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('posted'), transferId: z.string().min(1), ledgerTxId: z.string().min(1) }).strict(),
  z.object({ state: z.literal('refused'), code: z.string().min(1).max(128) }).strict(),
]);
export type BankInternalWithdrawal = z.infer<typeof bankInternalWithdrawalSchema>;

export type BankInternalWithdrawalResult =
  BankInternalWithdrawal | { readonly state: 'unknown'; readonly code: 'bank.internal_withdrawal_unknown' };

export interface BankInternalWithdrawalPort {
  settle(input: BankInternalWithdrawalInput): Promise<BankInternalWithdrawalResult>;
}
