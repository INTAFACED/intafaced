import { z } from 'zod';
import { quantSignalRulesSchema } from './quant-algo.js';

export const quantSimulatedStampSchema = z.object({
  environment: z.enum(['paper', 'backtest', 'shadow']),
  kind: z.enum(['paper', 'simulated']),
  claimLabel: z.enum(['Paper — not live performance', 'Historical simulation — not a forecast', 'Shadow — not live performance']),
  live: z.literal(false),
  simulated: z.literal(true),
});

export const quantEnvironmentInputSchema = z.object({
  environment: z.string().optional().nullable(),
  presentedAs: z.string().optional().nullable(),
});

export const quantDecimalSchema = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');

export const QUANT_SANDBOX_LANGUAGES = ['javascript', 'typescript', 'python'] as const;
export const quantLanguageSchema = z.enum(QUANT_SANDBOX_LANGUAGES);

export const quantAccountField = { accountId: z.string().guid().optional() };
export const quantWriteKeyField = { idempotencyKey: z.string().optional().nullable() };
export const quantClientIdField = { clientStrategyId: z.string().optional().nullable() };

export const quantStudioRiskInputSchema = z
  .object({
    maxDrawdown: z.string().optional(),
    maxNotional: z.string().optional(),
    kill: z.string().optional(),
  })
  .optional();

const quantFillSchema = z.object({
  side: z.enum(['buy', 'sell']),
  symbol: z.string(),
  qty: z.string(),
  price: z.string(),
  venue: z.literal('internal'),
});

const quantRejectReasonSchema = z.enum([
  'quantity invalid',
  'price invalid',
  'time in force invalid',
  'unknown symbol',
  'limit hit',
  'insufficient cash',
  'exceeds position',
  'no short rule',
  'unknown order',
  'not open',
]);

const quantOrderEventSchema = z.object({
  seq: z.number().int(),
  order: z.string(),
  kind: z.enum(['new', 'accepted', 'filled', 'rejected', 'cancel_pending', 'cancelled']),
  type: z.enum(['market', 'limit']),
  side: z.enum(['buy', 'sell']),
  symbol: z.string(),
  qty: z.string(),
  tif: z.enum(['gtc', 'ioc']),
  market: z.string(),
  limit: z.string().optional(),
  price: z.string().optional(),
  reason: quantRejectReasonSchema.optional(),
  notional: z.string().optional(),
  fee: z.string().optional(),
  cash: z.string().optional(),
  position: z.string().optional(),
  reserved: z.string().optional(),
});

const quantReverseLegSchema = z.object({
  leg: z.enum(['close', 'open']),
  side: z.enum(['buy', 'sell']),
  symbol: z.string(),
  qty: z.string(),
  checked: z.literal(true),
  outcome: z.enum(['filled', 'refused']),
  order: z.string(),
  reason: quantRejectReasonSchema.nullable(),
});

export const quantSandboxRunOutputSchema = z
  .object({
    ok: z.literal(true),
    language: quantLanguageSchema,
    logs: z.array(z.string()),
    cash: z.string(),
    pnl: z.string(),
    fills: z.array(quantFillSchema),
    positions: z.array(z.object({ symbol: z.string(), qty: z.string() })),
    events: z.array(quantOrderEventSchema),
    legs: z.array(quantReverseLegSchema),
    ticks: z.object({ label: z.literal('TEST'), path: z.record(z.string(), z.array(z.string())) }),
    venue: z.literal('internal'),
    venueVault: z.enum(['unset', 'set']),
    limits: z
      .object({
        wallClockMs: z.number().int().nullable(),
        memoryBytes: z.number().int().nullable(),
        outputBytes: z.number().int().nullable(),
        maxOps: z.number().int().nullable(),
        maxSource: z.number().int().nullable(),
      })
      .nullable()
      .default(null),
  })
  .merge(quantSimulatedStampSchema);

export const quantStudioBlockSchema = z.object({
  side: z.enum(['buy', 'sell']),
  symbol: z.string().min(1).max(32),
  qty: quantDecimalSchema,
});

const quantStrategyVersionRecordSchema = z
  .object({
    version: z.number().int().positive(),
    createdAt: z.string(),
    name: z.string(),
    language: z.literal('javascript'),
    source: z.string(),
    cash: z.string(),
    blocks: z.array(quantStudioBlockSchema),
    modules: quantSignalRulesSchema.nullable(),
    risk: z.object({
      maxDrawdown: z.string(),
      maxNotional: z.string(),
      kill: z.string(),
    }),
    releaseNote: z.string().default(''),
  })
  .merge(quantSimulatedStampSchema);

export const quantStrategyHeadRecordSchema = quantStrategyVersionRecordSchema.extend({
  id: z.string(),
  accountId: z.string().guid(),
  clientStrategyId: z.string(),
  deletedAt: z.string().nullable(),
  folder: z.string().default(''),
  description: z.string().default(''),
  organised: z.number().int().nonnegative().default(0),
  restores: z.number().int().nonnegative().default(0),
});

export const quantStrategyDetailRecordSchema = quantStrategyHeadRecordSchema.extend({
  versions: z.array(quantStrategyVersionRecordSchema),
});

export const quantStrategyDetailForLiveSchema = quantStrategyDetailRecordSchema.extend({
  liveApproval: z.object({ required: z.boolean(), approvedVersions: z.array(z.number().int().positive()) }),
});

export const quantCostEvidenceSchema = z.object({
  kind: z.string(),
  source: z.string(),
});

export const quantWalkForwardRunOutputSchema = z
  .object({
    ok: z.literal(true),
    runId: z.string(),
    strategyId: z.string(),
    walkForward: z.object({
      inSampleFrom: z.string(),
      inSampleTo: z.string(),
      outOfSampleFrom: z.string(),
      outOfSampleTo: z.string(),
    }),
    inSample: z.object({ fillCount: z.number().int(), notional: quantDecimalSchema }),
    outOfSample: z.object({ fillCount: z.number().int(), notional: quantDecimalSchema }),
    claimLabel: z.literal('Historical simulation — not a forecast'),
    outOfSampleLabel: z.string(),
    strategyVersion: z.number().int().positive(),
  })
  .merge(quantSimulatedStampSchema);

/** One stored run as its owner reads it back: what ran, when, how it ended, and the costs it was charged with. */
export const quantRunDetailSchema = z.object({
  runId: z.string(),
  kind: z.enum(['backtest', 'sandbox', 'paper']),
  strategyId: z.string().nullable(),
  strategyVersion: z.number().int().positive().nullable(),
  started: z.string(),
  finished: z.string().nullable(),
  outcome: z.string().nullable(),
  equityCurve: z.array(z.object({ ts: z.string(), equity: quantDecimalSchema })).nullable(),
  trades: z.array(z.object({ ts: z.string(), symbol: z.string(), qty: quantDecimalSchema, price: quantDecimalSchema })).nullable(),
  costs: z
    .object({
      fees: quantCostEvidenceSchema.nullable(),
      slippage: quantCostEvidenceSchema.nullable(),
      latency: quantCostEvidenceSchema.nullable(),
    })
    .nullable(),
  pnl: quantDecimalSchema.nullable(),
});
export type QuantRunDetail = z.infer<typeof quantRunDetailSchema>;
