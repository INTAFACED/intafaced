import { z } from 'zod';
import { signedAmountSchema, unsignedAmountSchema } from './wire-amount.js';

export const deskStatusSchema = z.object({
  published: z.boolean(),
  statusLine: z.string(),
  residual: z.string().nullable().optional(),
  assets: z.array(z.string()).nullable().optional(),
  minTier: z.string().nullable().optional(),
  makerRouting: z.object({ published: z.boolean(), residual: z.string().nullable().optional() }).optional(),
  midFeed: z.object({ wiring: z.string(), published: z.boolean(), residual: z.string().nullable().optional() }).optional(),
});
export type DeskStatus = z.infer<typeof deskStatusSchema>;

const convertFlowBoundsSchema = z.object({ minQty: unsignedAmountSchema, maxQty: unsignedAmountSchema }).nullable();
export const convertBoundsSchema = z.object({ convert: convertFlowBoundsSchema, oneClickBuy: convertFlowBoundsSchema });
export type ConvertBounds = z.infer<typeof convertBoundsSchema>;

export const optionsPolicySchema = z.object({
  settlementAssetLawStamped: z.boolean(),
  settlementFixingConfigured: z.boolean(),
  blockers: z.array(z.string()),
  residual: z.string(),
  statusLine: z.string(),
  allowed: z.object({ optionsOrders: z.boolean(), paperOptionsOrders: z.boolean(), liveOptionsOrders: z.boolean() }),
  europeanOnly: z.boolean(),
  fullCollateralV1: z.boolean(),
});
export type OptionsPolicy = z.infer<typeof optionsPolicySchema>;

export const greeksSchema = z.union([
  z.object({
    ok: z.literal(true),
    npv: signedAmountSchema,
    delta: signedAmountSchema,
    gamma: signedAmountSchema,
    vega: signedAmountSchema,
    theta: signedAmountSchema,
  }),
  z.object({ ok: z.literal(false), code: z.string(), message: z.string(), field: z.string().optional() }),
]);

export const batchItemSchema = z.object({
  index: z.number().int(),
  clientOrderId: z.string().nullable(),
  status: z.enum(['success', 'refused', 'unknown']),
  order: z.object({ id: z.string(), status: z.string() }).passthrough().optional(),
  error: z.object({ message: z.string(), intafacedCode: z.string().optional() }).passthrough().optional(),
});
export type BatchItem = z.infer<typeof batchItemSchema>;

export const icebergAnswerSchema = z.object({ id: z.string(), status: z.string(), displayQty: z.string().optional() });
