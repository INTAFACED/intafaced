import { z } from 'zod';
import { signedAmountSchema, unsignedAmountSchema } from './wire-amount.js';

export const algoResultSchema = z.object({
  quotes: z.array(z.object({ quoteAsset: z.string(), filledQty: unsignedAmountSchema, averageFillPrice: unsignedAmountSchema.nullable() })),
});
export type AlgoResult = z.infer<typeof algoResultSchema>;

export const algoListSchema = z.object({ rows: z.array(z.object({ id: z.string() })), nextCursor: z.string().nullable() });
export type AlgoListPage = z.infer<typeof algoListSchema>;

export const algoPolicySchema = z.object({
  productKind: z.string(),
  capability: z.object({ createEnabled: z.boolean(), jobsEnabled: z.boolean(), icebergs: z.string() }),
  immatureKinds: z.array(z.string()),
  volumeImmatureCode: z.string(),
  cancelIncompleteCode: z.string(),
});
export type AlgoPolicy = z.infer<typeof algoPolicySchema>;

export const otcMakersSchema = z.object({
  published: z.boolean(),
  makers: z.array(z.object({ id: z.string(), name: z.string(), route: z.enum(['platform', 'outside']) })),
  selectCap: z.number().int().nullable(),
  emptyLabel: z.string().nullable(),
});
export type OtcMakers = z.infer<typeof otcMakersSchema>;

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

const rfqBoardStatusSchema = z.enum(['open', 'accepted', 'settled', 'expired']);
export const rfqBoardSchema = z.object({
  groups: z.array(
    z.object({
      status: rfqBoardStatusSchema,
      count: z.number().int(),
      requests: z.array(
        z.object({
          rfqId: z.string(),
          status: rfqBoardStatusSchema,
          side: z.enum(['buy', 'sell']),
          baseAsset: z.string(),
          quoteAsset: z.string(),
          qty: unsignedAmountSchema,
          createdAt: z.string(),
          quotes: z.array(
            z.object({
              quoteId: z.string(),
              makerId: z.string().nullable(),
              rfqSeq: z.number().int(),
              quotedPrice: unsignedAmountSchema,
              userNotional: unsignedAmountSchema,
              spreadBps: z.number().int(),
              lifecycle: z.string(),
              test: z.boolean(),
              rank: z.number().int(),
              best: z.boolean(),
              expiresAt: z.string(),
            }),
          ),
        }),
      ),
    }),
  ),
  more: z.boolean(),
});
export type RfqBoard = z.infer<typeof rfqBoardSchema>;
export type RfqBoardStatus = z.infer<typeof rfqBoardStatusSchema>;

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
export type GreeksAnswer = z.infer<typeof greeksSchema>;

export const batchItemSchema = z.object({
  index: z.number().int(),
  clientOrderId: z.string().nullable(),
  status: z.enum(['success', 'refused', 'unknown']),
  order: z.object({ id: z.string(), status: z.string() }).passthrough().optional(),
  error: z.object({ message: z.string(), intafacedCode: z.string().optional() }).passthrough().optional(),
});
export type BatchItem = z.infer<typeof batchItemSchema>;
export const batchSchema = z.object({ results: z.array(batchItemSchema) });

export const icebergAnswerSchema = z.object({ id: z.string(), status: z.string(), displayQty: z.string().optional() });

export const previewSizesSchema = z.object({ sliceQtys: z.array(unsignedAmountSchema) });
