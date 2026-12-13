import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { payAmountStringSchema, payAssetCodeSchema, payMerchantIdSchema, payTimestampSchema } from './merchant-control.js';
import { payListCursorSchema, payListSearchSchema, payPageSchema } from './pay-merchant-reads.js';

const pageLimitSchema = z.number().int().min(1).max(200).optional();

export const payCreateLinkInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    label: z.string().min(1).max(120),
    profileId: z.string().guid().nullish(),
    amount: payAmountStringSchema.optional(),
    currency: payAssetCodeSchema.optional(),
    priceId: z.string().guid().optional(),
    expiresAt: payTimestampSchema.optional(),
    maxUses: z.number().int().min(1).max(1_000_000).optional(),
    idempotencyKey: z.string().optional(),
    confirmation: z
      .union([
        z.object({ kind: z.literal('message'), message: z.string().max(500) }).strict(),
        z.object({ kind: z.literal('redirect'), url: z.string().max(2048) }).strict(),
      ])
      .optional(),
  })
  .strict();
export type PayCreateLinkInput = z.infer<typeof payCreateLinkInputSchema>;

export const payCreateLinkOutputSchema = z
  .object({
    id: z.string().guid(),
    token: z.string().min(8).max(200),
    prefix: z.string().min(1).max(64),
    label: z.string(),
    expiresAt: payTimestampSchema,
    maxUses: z.number().int().nullable(),
    checkoutUrl: z.string().min(1).max(2048),
  })
  .strict();
export type PayCreateLinkOutput = z.infer<typeof payCreateLinkOutputSchema>;

export const payLinkListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
    search: payListSearchSchema.optional(),
    assetId: assetIdSchema.trim().min(1).max(16).optional(),
    from: payTimestampSchema.optional(),
    to: payTimestampSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const payLinkListItemSchema = z
  .object({
    id: z.string().guid(),
    prefix: z.string().min(1).max(64),
    label: z.string(),
    amount: payAmountStringSchema.nullable(),
    currency: z.string().nullable(),
    active: z.boolean(),
    expiresAt: z.string().nullable(),
    maxUses: z.number().int().nullable(),
    uses: z.number().int(),
    createdAt: z.string(),
    priceId: z.string().guid().nullable().optional(),
    token: z.string().min(8).max(200).nullable(),
    checkoutUrl: z.string().min(1).max(2048).nullable(),
    inactiveMessage: z.string().max(500).nullable().optional(),
    confirmationMessage: z.string().max(500).nullable().optional(),
    confirmationUrl: z.string().max(2048).nullable().optional(),
    embedSnippet: z.string().max(4000).nullable().optional(),
  })
  .strict();
export type PayLinkListItem = z.infer<typeof payLinkListItemSchema>;

export const payLinkListPageSchema = payPageSchema(payLinkListItemSchema);

export const payGetLinkInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    linkId: z.string().guid(),
  })
  .strict();
export type PayGetLinkInput = z.infer<typeof payGetLinkInputSchema>;
