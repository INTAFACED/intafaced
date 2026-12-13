import { z } from 'zod';
import { ledgerFeeRevenueAssetSchema } from './ledger-fee-revenue.js';

export const OPS_COST_CATEGORY_INVALID = 'ops.cost_category_invalid' as const;
export const OPS_COST_AMOUNT_INVALID = 'ops.cost_amount_invalid' as const;
export const OPS_COST_PERIOD_INVALID = 'ops.cost_period_invalid' as const;
export const OPS_COST_STORAGE_UNCONFIGURED = 'ops.cost_storage_unconfigured' as const;

export const OPS_COST_REFUSAL_CODES = [
  OPS_COST_CATEGORY_INVALID,
  OPS_COST_AMOUNT_INVALID,
  OPS_COST_PERIOD_INVALID,
  OPS_COST_STORAGE_UNCONFIGURED,
] as const;

export const OPS_COST_CATEGORIES = [
  'liquidity',
  'insurance_default_capital',
  'custody',
  'data',
  'support',
  'compliance',
  'infrastructure',
] as const;
export type OpsCostCategory = (typeof OPS_COST_CATEGORIES)[number];

export const opsCostPeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'period is a month like 2026-10');

export const opsCostAmountSchema = z
  .string({ error: (issue) => (issue.input === undefined ? undefined : 'JS number refused — amounts are decimal strings') })
  .regex(/^\d+(\.\d{1,18})?$/, 'cost amounts are non-negative decimal strings (max 18dp)');

const assetSchema = z.string().regex(/^[A-Z0-9]{2,12}$/, 'asset is an upper-case code such as USD');

export const opsCostEntryFieldsSchema = z.object({
  period: z.string(),
  category: z.string(),
  amount: z.string(),
  asset: z.string(),
  sourceNote: z.string().min(1).max(500),
});
export type OpsCostEntryFields = z.infer<typeof opsCostEntryFieldsSchema>;

export const opsCostEntryInputSchema = opsCostEntryFieldsSchema.extend({
  idempotencyKey: z.string(),
  approvalId: z.string(),
  operationId: z.string(),
});
export type OpsCostEntryInput = z.infer<typeof opsCostEntryInputSchema>;

export const opsCostEntrySchema = z.object({
  key: z.string(),
  period: opsCostPeriodSchema,
  category: z.enum(OPS_COST_CATEGORIES),
  version: z.number().int().min(1),
  amount: opsCostAmountSchema,
  asset: assetSchema,
  sourceNote: z.string(),
  enteredBy: z.string(),
  approverId: z.string(),
  enteredAt: z.string(),
});
export type OpsCostEntry = z.infer<typeof opsCostEntrySchema>;

export const opsCostLineSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_entered'), category: z.enum(OPS_COST_CATEGORIES) }),
  z.object({
    status: z.literal('entered'),
    category: z.enum(OPS_COST_CATEGORIES),
    current: opsCostEntrySchema,
    history: z.array(opsCostEntrySchema),
  }),
]);
export type OpsCostLine = z.infer<typeof opsCostLineSchema>;

export const opsVenueRevenueSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    empty: z.boolean(),
    freshness: z.string(),
    points: z.array(z.object({ metricId: z.string(), value: z.string(), dim: z.string().nullable() })),
  }),
  z.object({ status: z.literal('unavailable'), code: z.string(), message: z.string() }),
]);

export const opsVenueEconomicsSchema = z.object({
  asOf: z.string(),
  period: opsCostPeriodSchema,
  revenue: opsVenueRevenueSchema,
  costs: z.array(opsCostLineSchema),
  completeness: z.discriminatedUnion('status', [
    z.object({ status: z.literal('complete') }),
    z.object({ status: z.literal('incomplete'), missing: z.array(z.enum(OPS_COST_CATEGORIES)).min(1) }),
  ]),
  costTotals: z.object({ partial: z.boolean(), byAsset: z.array(z.object({ asset: z.string(), amount: z.string() })) }),
  feeRevenue: z
    .discriminatedUnion('status', [
      z.object({ status: z.literal('ok'), assets: z.array(ledgerFeeRevenueAssetSchema) }),
      z.object({ status: z.literal('unavailable'), code: z.string(), message: z.string() }),
    ])
    .optional(),
  net: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('unavailable'),
      reason: z.enum(['revenue_asset_unknown', 'revenue_unavailable', 'costs_incomplete']),
    }),
    z.object({
      status: z.literal('ok'),
      byAsset: z.array(
        z.object({
          asset: z.string(),
          revenue: z.string().regex(/^-?\d+(\.\d{1,18})?$/),
          costs: z.string().regex(/^\d+(\.\d{1,18})?$/),
          net: z.string().regex(/^-?\d+(\.\d{1,18})?$/),
        }),
      ),
    }),
  ]),
});
export type OpsVenueEconomics = z.infer<typeof opsVenueEconomicsSchema>;
