import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const PAYMENT_VIEW_COLUMNS = ['payment', 'amount', 'status', 'method', 'created', 'customerEmail', 'railRef'] as const;
export const paymentViewColumnSchema = z.enum(PAYMENT_VIEW_COLUMNS);
export type PaymentViewColumn = z.infer<typeof paymentViewColumnSchema>;

export const PAYMENT_VIEW_DEFAULT_COLUMNS: readonly PaymentViewColumn[] = ['payment', 'amount', 'status', 'method', 'created'];

const statusSchema = z.enum(['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed']);

export const paymentViewFiltersSchema = z
  .object({
    status: statusSchema.optional(),
    search: z.string().trim().min(1).max(200).optional(),
    assetId: assetIdSchema.trim().min(1).max(32).optional(),
    date: z.enum(['today', '7d', '30d']).optional(),
  })
  .strict();
export type PaymentViewFilters = z.infer<typeof paymentViewFiltersSchema>;

export const paymentViewVisibilitySchema = z.enum(['private', 'shared']);

const viewNameSchema = z.string().trim().min(1).max(60);
const viewColumnsSchema = z
  .array(paymentViewColumnSchema)
  .min(1)
  .max(PAYMENT_VIEW_COLUMNS.length)
  .refine((cols) => new Set(cols).size === cols.length, 'a column is named twice');

export const paymentViewSchema = z
  .object({
    id: z.string().guid(),
    name: z.string(),
    visibility: paymentViewVisibilitySchema,
    filters: paymentViewFiltersSchema,
    columns: z.array(paymentViewColumnSchema),
    mine: z.boolean(),
    editable: z.boolean(),
    revision: z.number().int().min(0),
    createdAt: z.string().datetime({ offset: true }),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type PaymentView = z.infer<typeof paymentViewSchema>;

export const paymentViewListSchema = z.object({ items: z.array(paymentViewSchema), nextCursor: z.string().nullable() }).strict();

export const paymentViewCreateInputSchema = z
  .object({
    name: viewNameSchema,
    visibility: paymentViewVisibilitySchema,
    filters: paymentViewFiltersSchema,
    columns: viewColumnsSchema,
  })
  .strict();

export const paymentViewUpdateInputSchema = z
  .object({
    viewId: z.string().guid(),
    expectedRevision: z.number().int().min(0),
    name: viewNameSchema.optional(),
    filters: paymentViewFiltersSchema.optional(),
    columns: viewColumnsSchema.optional(),
  })
  .strict();

export const paymentViewDeleteInputSchema = z.object({ viewId: z.string().guid() }).strict();
export const paymentViewDeletedSchema = z.object({ deleted: z.literal(true) }).strict();

export const PAYMENT_MASKED_FIELDS = ['customerEmail'] as const;
export const paymentMaskedFieldSchema = z.enum(PAYMENT_MASKED_FIELDS);
export type PaymentMaskedField = z.infer<typeof paymentMaskedFieldSchema>;

export const PAYMENT_UNMASK_REASON_MIN = 8;

export const paymentUnmaskInputSchema = z
  .object({
    paymentId: z.string().guid(),
    field: paymentMaskedFieldSchema,
    reason: z.string().trim().max(500),
  })
  .strict();

export const paymentUnmaskedSchema = z
  .object({
    paymentId: z.string().guid(),
    field: paymentMaskedFieldSchema,
    value: z.string().nullable(),
    auditId: z.string().guid(),
  })
  .strict();

export const paymentUnmaskReadsInputSchema = z
  .object({
    paymentId: z.string().guid().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().min(1).max(300).optional(),
  })
  .strict();

export const paymentUnmaskReadSchema = z
  .object({
    id: z.string().guid(),
    paymentId: z.string().guid(),
    field: paymentMaskedFieldSchema,
    actorId: z.string(),
    actorRole: z.enum(['owner', 'admin', 'finance', 'developer', 'viewer']),
    reason: z.string(),
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const paymentUnmaskReadPageSchema = z
  .object({ items: z.array(paymentUnmaskReadSchema), nextCursor: z.string().nullable() })
  .strict();

export const paymentListPrivacySchema = z.object({ customerEmail: z.string().nullable() }).strict();
