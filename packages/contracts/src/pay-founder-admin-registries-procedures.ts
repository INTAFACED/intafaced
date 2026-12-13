import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { NO_SECRET_MESSAGE, noSecret, reasonSchema } from './pay-founder-admin-procedures.js';
import { payAmountStringSchema, payAssetCodeSchema } from './merchant-control.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const venueIdSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'venue ids are lowercase words joined by hyphens');

export const displayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N} ._()&/+-]+$/u, 'letters, digits, spaces and . _ ( ) & / + - only')
  .refine(noSecret, NO_SECRET_MESSAGE);

export const VENUE_MODES = ['disabled', 'testnet', 'live'] as const;

export const venueModeSchema = z.enum(VENUE_MODES);

export const pairSchema = z.string().regex(/^[A-Z0-9]{2,16}\/[A-Z0-9]{2,16}$/, 'pairs look like BASE/QUOTE');

export const versionSchema = z.number().int().min(1).max(2_147_483_647);

export const approvalFields = {
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
};

export const venueSaveInputSchema = z
  .object({
    venueId: venueIdSchema,
    displayName: displayNameSchema,
    mode: venueModeSchema,
    priority: z.number().int().min(0).max(100_000),
    enabled: z.boolean(),
    minOrder: payAmountStringSchema.nullable(),
    maxOrder: payAmountStringSchema.nullable(),
    supportedPairs: z.array(pairSchema).max(200),
    expectedVersion: versionSchema.nullable(),
    reason: reasonSchema,
    ...approvalFields,
  })
  .strict();

export const networkIdSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'network ids are lowercase words joined by hyphens');

export const assetCodeSchema = payAssetCodeSchema.regex(/^[A-Z0-9]{1,16}$/, 'asset codes are upper-case letters and digits');

export const FEE_ESTIMATE_SOURCES = ['fixed', 'venue_quote', 'chain_estimate'] as const;

export const feeEstimateSourceSchema = z.enum(FEE_ESTIMATE_SOURCES);

export const networkSaveInputSchema = z
  .object({
    networkId: networkIdSchema,
    displayName: displayNameSchema,
    assetCodes: z.array(assetCodeSchema).max(100),
    confirmationsRequired: z.number().int().min(1).max(100_000).nullable(),
    enabled: z.boolean(),
    feeEstimateSource: feeEstimateSourceSchema.nullable(),
    feeEstimateAmount: payAmountStringSchema.nullable(),
    expectedVersion: versionSchema.nullable(),
    reason: reasonSchema,
    ...approvalFields,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.feeEstimateSource === 'fixed' && v.feeEstimateAmount === null) {
      ctx.addIssue({ code: 'custom', path: ['feeEstimateAmount'], message: 'a fixed fee source needs an amount' });
    }
    if (v.feeEstimateSource !== 'fixed' && v.feeEstimateAmount !== null) {
      ctx.addIssue({ code: 'custom', path: ['feeEstimateAmount'], message: 'an amount belongs only to the fixed fee source' });
    }
  });

export const merchantIdSchema = z.string().guid();

export const walletRouteSaveInputSchema = z
  .object({
    assetCode: assetCodeSchema,
    networkId: networkIdSchema,
    payoutAllowed: z.boolean(),
    merchantAllow: z.array(merchantIdSchema).max(1000),
    merchantDeny: z.array(merchantIdSchema).max(1000),
    maxSinglePayout: payAmountStringSchema.nullable(),
    expectedVersion: versionSchema.nullable(),
    reason: reasonSchema,
    ...approvalFields,
  })
  .strict();

export const registryPreviewInputSchema = z.discriminatedUnion('registry', [
  z.object({ registry: z.literal('venue'), change: venueSaveInputSchema }).strict(),
  z.object({ registry: z.literal('network'), change: networkSaveInputSchema }).strict(),
  z.object({ registry: z.literal('wallet_route'), change: walletRouteSaveInputSchema }).strict(),
]);

export const registryPreviewSchema = z
  .object({
    needsDualControl: z.boolean(),
    reasons: z.array(z.string()),
    actionType: z.string(),
    payloadHash: z.string(),
  })
  .strict();

const SAMPLE_NETWORK = {
  networkId: 'base-sepolia',
  displayName: 'Base Sepolia',
  assetCodes: ['USDC'],
  confirmationsRequired: 12,
  enabled: true,
  feeEstimateSource: 'chain_estimate',
  feeEstimateAmount: null,
  expectedVersion: null,
  reason: 'add the test network',
};

export const PAY_FOUNDER_ADMIN_REGISTRIES_PREVIEW = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.registries.preview',
  kind: 'query',
  path: 'founderAdmin.registries.preview',
  access: { caller: 'founder' },
  refusals: {},
  input: registryPreviewInputSchema,
  checks: {
    display_name_holds: { at: ['input|0.change.displayName', 'input|1.change.displayName'], says: NO_SECRET_MESSAGE },
    reason_holds: { at: ['input|0.change.reason', 'input|1.change.reason', 'input|2.change.reason'], says: NO_SECRET_MESSAGE },
    network_save_input_holds: {
      at: 'input|1.change',
      says: 'a fixed fee source needs an amount; an amount belongs only to the fixed fee source',
    },
  },
  output: registryPreviewSchema,
  samples: [
    { verdict: 'accept', input: { registry: 'network', change: SAMPLE_NETWORK } },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      by: 'display_name_holds',
      input: { registry: 'network', change: { ...SAMPLE_NETWORK, displayName: 'abcdefghij0123456789abcdefghij0123456789' } },
    },
    {
      verdict: 'refuse',
      by: 'reason_holds',
      input: { registry: 'network', change: { ...SAMPLE_NETWORK, reason: 'password: hunter2' } },
    },
    {
      verdict: 'refuse',
      by: 'network_save_input_holds',
      input: { registry: 'network', change: { ...SAMPLE_NETWORK, feeEstimateSource: 'fixed', feeEstimateAmount: null } },
    },
  ],
});
