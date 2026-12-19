import { z } from 'zod';
import type { ServiceName } from './service-keys.js';
import { securityLockSchema } from './identity.js';

export const SUPPORT_WITHDRAWAL_FREEZE_PATH = '/internal/support/withdrawal-freeze';

export const SUPPORT_WITHDRAWAL_FREEZE_CALLERS: readonly ServiceName[] = ['svc-support'];

export const supportWithdrawalFreezeInputSchema = z
  .object({
    userId: z.string().guid(),
    ticketId: z.string().guid(),
    operatorId: z.string().guid(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type SupportWithdrawalFreezeInput = z.infer<typeof supportWithdrawalFreezeInputSchema>;

export const supportWithdrawalFreezeResultSchema = z
  .object({
    recordedBy: z.literal('svc-identity'),
    lock: securityLockSchema,
    changed: z.boolean(),
    auditId: z.string().guid(),
    recordedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type SupportWithdrawalFreezeResult = z.infer<typeof supportWithdrawalFreezeResultSchema>;

export const SUPPORT_WITHDRAWAL_FREEZE_RECORDS_PATH = '/internal/support/withdrawal-freeze/records';

export const supportWithdrawalFreezeRecordsInputSchema = z
  .object({
    userId: z.string().guid(),
    ticketId: z.string().guid(),
  })
  .strict();
export type SupportWithdrawalFreezeRecordsInput = z.infer<typeof supportWithdrawalFreezeRecordsInputSchema>;

export const supportWithdrawalFreezeRecordSchema = z
  .object({
    id: z.string().guid(),
    ticketId: z.string().guid(),
    operatorId: z.string().guid(),
    reason: z.string().min(1).max(500),
    lockSet: z.boolean(),
    recordedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type SupportWithdrawalFreezeRecord = z.infer<typeof supportWithdrawalFreezeRecordSchema>;

export const supportWithdrawalFreezeRecordsResultSchema = z
  .object({
    recordedBy: z.literal('svc-identity'),
    records: z.array(supportWithdrawalFreezeRecordSchema).max(50),
  })
  .strict();
export type SupportWithdrawalFreezeRecordsResult = z.infer<typeof supportWithdrawalFreezeRecordsResultSchema>;
