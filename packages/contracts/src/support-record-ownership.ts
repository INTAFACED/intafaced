import { z } from 'zod';
import type { ServiceName } from './service-keys.js';

export const SUPPORT_RECORD_OWNERSHIP_PATH = '/internal/support/record-ownership';

export const SUPPORT_RECORD_OWNERSHIP_CALLERS: readonly ServiceName[] = ['svc-support'];

export const SUPPORT_OWNED_RECORD_KINDS = ['withdrawal', 'deposit'] as const;
export type SupportOwnedRecordKind = (typeof SUPPORT_OWNED_RECORD_KINDS)[number];

export const supportRecordOwnershipInputSchema = z
  .object({
    kind: z.enum(SUPPORT_OWNED_RECORD_KINDS),
    recordId: z.string().guid(),
    userId: z.string().min(1).max(128),
  })
  .strict();
export type SupportRecordOwnershipInput = z.infer<typeof supportRecordOwnershipInputSchema>;

export const supportRecordOwnershipResultSchema = z.object({ owned: z.boolean() }).strict();
export type SupportRecordOwnershipResult = z.infer<typeof supportRecordOwnershipResultSchema>;
