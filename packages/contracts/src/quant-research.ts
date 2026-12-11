import { z } from 'zod';
import { jsonValueSchema } from './procedure-strict-schema.js';

const decimalText = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
const percentiles = z.object({ p5: decimalText, p25: decimalText, p50: decimalText, p75: decimalText, p95: decimalText });

export const quantMonteCarloSchema = z.object({
  runId: z.string(),
  runs: z.number().int().positive(),
  seed: z.number().int().nonnegative(),
  roundTrips: z.number().int().positive(),
  startCash: decimalText,
  maxDrawdownPercent: percentiles,
  finalEquity: percentiles,
  ruinProbabilityPercent: decimalText.nullable(),
  ruinLevel: decimalText.nullable(),
  simulated: z.literal(true),
  live: z.literal(false),
  claimLabel: z.literal('Simulated resampling of a historical simulation — not a forecast'),
});
export type QuantMonteCarlo = z.infer<typeof quantMonteCarloSchema>;

export const QUANT_LAKE_KINDS = ['tick', 'book', 'fill'] as const;
const range = z.object({ from: z.string(), to: z.string() });

export const quantLakeCatalogueInputSchema = z
  .object({ symbol: z.string().min(1).max(32).optional(), kind: z.enum(QUANT_LAKE_KINDS).optional() })
  .optional();

export const quantLakeDatasetSchema = z.object({
  kind: z.enum(QUANT_LAKE_KINDS),
  rows: z.number().int().nonnegative(),
  first: z.string().nullable(),
  last: z.string().nullable(),
  coverage: z.array(range),
  gaps: z.array(range),
  latest: z.array(z.object({ observedAt: z.string(), payload: z.record(z.string(), jsonValueSchema) })),
});

export const quantLakeCatalogueSchema = z.object({
  captureSeconds: z.number().int().positive(),
  retentionDays: z.number().int().positive(),
  keptFrom: z.string(),
  asOf: z.string(),
  symbols: z.array(
    z.object({
      symbol: z.string(),
      capturing: z.boolean(),
      datasets: z.array(quantLakeDatasetSchema),
    }),
  ),
  source: z.literal('INTAFACED exchange public market data'),
});
export type QuantLakeCatalogue = z.infer<typeof quantLakeCatalogueSchema>;

export const quantLakeCaptureInputSchema = z.object({
  symbol: z.string().min(1).max(32),
  capturing: z.boolean(),
  reason: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().min(1).max(200),
});

export const QUANT_APPROVAL_DECISIONS = ['pending', 'approved', 'rejected'] as const;

export const quantApprovalPolicySchema = z.object({
  required: z.boolean().nullable(),
  setAt: z.string().nullable(),
});

export const quantApprovalRowSchema = z.object({
  approvalId: z.string(),
  strategyVersion: z.number().int().positive(),
  contentHash: z.string(),
  requester: z.string(),
  reviewer: z.string().nullable(),
  decision: z.enum(QUANT_APPROVAL_DECISIONS),
  reason: z.string(),
  requestedAt: z.string(),
  decidedAt: z.string().nullable(),
  current: z.boolean(),
});

export const quantApprovalStateSchema = z.object({
  strategyId: z.string(),
  ownerId: z.string(),
  policy: quantApprovalPolicySchema,
  version: z.number().int().positive(),
  contentHash: z.string(),
  live: z.object({ allowed: z.boolean(), code: z.string().nullable() }),
  approvals: z.array(quantApprovalRowSchema),
  canDecide: z.boolean(),
});
export type QuantApprovalState = z.infer<typeof quantApprovalStateSchema>;
