import { z } from 'zod';
import { supportTicketPrioritySchema, supportTicketStatusSchema } from './support.js';

export const SUPPORT_BULK_ERROR_CODES = ['support.bulk_cap_unset', 'support.bulk_too_large'] as const;
export type SupportBulkErrorCode = (typeof SUPPORT_BULK_ERROR_CODES)[number];

export const SUPPORT_BULK_CAP_KEY = 'support.bulk_cap' as const;

export const SUPPORT_BULK_TRANSPORT_MAX = 1000;

export const supportBulkChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assign'), assigneeId: z.string().guid() }).strict(),
  z.object({ kind: z.literal('status'), status: supportTicketStatusSchema }).strict(),
  z.object({ kind: z.literal('priority'), priority: supportTicketPrioritySchema.nullable() }).strict(),
]);
export type SupportBulkChange = z.infer<typeof supportBulkChangeSchema>;

export const supportBulkInputSchema = z
  .object({
    batchKey: z.string().min(8).max(120),
    ticketIds: z.array(z.string().guid()).min(1).max(SUPPORT_BULK_TRANSPORT_MAX),
    change: supportBulkChangeSchema,
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((v) => new Set(v.ticketIds).size === v.ticketIds.length, { message: 'a request appears once in a batch', path: ['ticketIds'] });
export type SupportBulkInput = z.infer<typeof supportBulkInputSchema>;

export const SUPPORT_BULK_OUTCOMES = ['changed', 'unchanged', 'refused'] as const;
export const supportBulkOutcomeSchema = z.enum(SUPPORT_BULK_OUTCOMES);

export const supportBulkResultSchema = z
  .object({
    batchKey: z.string(),
    results: z.array(
      z
        .object({
          ticketId: z.string().guid(),
          outcome: supportBulkOutcomeSchema,
          code: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type SupportBulkResult = z.infer<typeof supportBulkResultSchema>;

export const supportBulkPolicySchema = z
  .object({
    cap: z.number().int().positive().nullable(),
    missing: z.literal(SUPPORT_BULK_CAP_KEY).nullable(),
  })
  .strict();
export type SupportBulkPolicy = z.infer<typeof supportBulkPolicySchema>;

export const supportBulkKey = (batchKey: string, ticketId: string): string => `bulk:${batchKey}:${ticketId}`;
