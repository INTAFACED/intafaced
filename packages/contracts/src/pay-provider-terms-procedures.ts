import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';
import { payAmountStringSchema } from './merchant-control.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;
const FOUNDER = { caller: 'founder' } as const;

export const providerIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,39}$/, 'provider ids are 2 to 40 lowercase letters, digits and hyphens, starting with a letter');

export const providerAssetCodeSchema = z.string().regex(/^[A-Z0-9]{1,16}$/, 'asset codes are upper-case letters and digits');

export const providerFeePercentSchema = z
  .string()
  .regex(/^(0|[1-9]\d?)(\.\d{1,4})?$/, 'a percentage from 0 to 99.9999 with at most 4 decimal places');

export const providerReservePercentSchema = z
  .string()
  .regex(/^(100(\.0{1,2})?|(0|[1-9]\d?)(\.\d{1,2})?)$/, 'a percentage up to 100 with at most 2 decimal places');

export const providerFeeLineSchema = z
  .object({
    assetCode: providerAssetCodeSchema,
    decimals: z.number().int().min(0).max(18),
    percent: providerFeePercentSchema,
    fixed: payAmountStringSchema,
  })
  .strict();
export type ProviderFeeLine = z.infer<typeof providerFeeLineSchema>;

export const PROVIDER_ROUNDINGS = ['half_up', 'half_even', 'down', 'up'] as const;
export const providerRoundingSchema = z.enum(PROVIDER_ROUNDINGS);
export type ProviderRounding = z.infer<typeof providerRoundingSchema>;

export const PROVIDER_RESERVE_BASES = ['gross', 'net'] as const;

export const providerReserveTermsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z
    .object({
      kind: z.literal('rolling'),
      percent: providerReservePercentSchema,
      holdDays: z.number().int().min(1).max(3650),
      basis: z.enum(PROVIDER_RESERVE_BASES),
    })
    .strict(),
]);
export type ProviderReserveTerms = z.infer<typeof providerReserveTermsSchema>;

export const providerTermsSchema = z
  .object({
    providerId: providerIdSchema,
    fees: z.array(providerFeeLineSchema).min(1).max(50).nullable(),
    rounding: providerRoundingSchema.nullable(),
    reserve: providerReserveTermsSchema.nullable(),
  })
  .strict();
export type ProviderTerms = z.infer<typeof providerTermsSchema>;

const stamp = z.string().datetime({ offset: true });
const actorSchema = z.string().min(1).max(128);
const versionSchema = z.number().int().min(1).max(2_147_483_647);

export const providerTermsViewSchema = providerTermsSchema
  .extend({ version: versionSchema, updatedAt: stamp, updatedBy: actorSchema })
  .strict();
export type ProviderTermsView = z.infer<typeof providerTermsViewSchema>;

export const providerTermsListSchema = z.object({ providers: z.array(providerTermsViewSchema) }).strict();
export type ProviderTermsList = z.infer<typeof providerTermsListSchema>;

export const providerTermsEventSchema = z
  .object({
    seq: z.number().int().min(1),
    providerId: providerIdSchema,
    version: versionSchema,
    actorId: actorSchema,
    before: providerTermsSchema.nullable(),
    after: providerTermsSchema,
    reason: z.string(),
    createdAt: stamp,
  })
  .strict();
export type ProviderTermsEvent = z.infer<typeof providerTermsEventSchema>;

export const providerTermsHistoryInputSchema = z
  .object({ providerId: providerIdSchema.optional(), limit: z.number().int().min(1).max(200).optional() })
  .strict();

export const providerTermsReasonSchema = z
  .string()
  .regex(/^\S[\s\S]{1,498}\S$/, '3 to 500 characters, not starting or ending with a space');

export const providerTermsSetInputSchema = providerTermsSchema
  .extend({ expectedVersion: versionSchema.nullable(), reason: providerTermsReasonSchema })
  .strict();
export type ProviderTermsSetInput = z.infer<typeof providerTermsSetInputSchema>;

export const providerTermsQuoteInputSchema = z
  .object({ providerId: providerIdSchema, assetCode: providerAssetCodeSchema, amount: payAmountStringSchema })
  .strict();
export type ProviderTermsQuoteInput = z.infer<typeof providerTermsQuoteInputSchema>;

const signedAmount = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'a signed decimal string with at most 18 decimal places');

export const providerTermsQuoteSchema = z
  .object({
    providerId: providerIdSchema,
    termsVersion: versionSchema,
    assetCode: providerAssetCodeSchema,
    amount: payAmountStringSchema,
    fee: payAmountStringSchema,
    net: signedAmount,
    reserve: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('none') }).strict(),
      z
        .object({
          kind: z.literal('rolling'),
          held: payAmountStringSchema,
          holdDays: z.number().int().min(1).max(3650),
          basis: z.enum(PROVIDER_RESERVE_BASES),
        })
        .strict(),
    ]),
  })
  .strict();
export type ProviderTermsQuote = z.infer<typeof providerTermsQuoteSchema>;

export const PROVIDER_TERMS_SET_REFUSALS = Object.freeze({
  'pay.provider_terms_exists': 'CONFLICT',
  'pay.provider_terms_not_found': 'NOT_FOUND',
  'pay.provider_terms_version_conflict': 'CONFLICT',
  'pay.provider_terms_unchanged': 'BAD_REQUEST',
  'pay.provider_fee_asset_twice': 'BAD_REQUEST',
  'pay.provider_fee_fixed_precision': 'BAD_REQUEST',
  'pay.provider_reserve_percent_zero': 'BAD_REQUEST',
  'pay.provider_amount_invalid': 'BAD_REQUEST',
} as const satisfies Refusals);

export const PROVIDER_TERMS_USE_REFUSALS = Object.freeze({
  'pay.provider_terms_unset': 'PRECONDITION_FAILED',
  'pay.provider_fee_schedule_unset': 'PRECONDITION_FAILED',
  'pay.provider_fee_asset_unset': 'PRECONDITION_FAILED',
  'pay.provider_rounding_unset': 'PRECONDITION_FAILED',
  'pay.provider_reserve_terms_unset': 'PRECONDITION_FAILED',
  'pay.provider_amount_precision': 'BAD_REQUEST',
  'pay.provider_amount_invalid': 'BAD_REQUEST',
} as const satisfies Refusals);

export type ProviderTermsRefusalCode = keyof typeof PROVIDER_TERMS_SET_REFUSALS | keyof typeof PROVIDER_TERMS_USE_REFUSALS;

const SAMPLE_TERMS = {
  providerId: 'test-acquirer',
  fees: [{ assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.30' }],
  rounding: 'half_up',
  reserve: { kind: 'rolling', percent: '10', holdDays: 90, basis: 'gross' },
};

export const PAY_FOUNDER_ADMIN_PROVIDER_TERMS_LIST = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.providerTerms.list',
  kind: 'query',
  path: 'founderAdmin.providerTerms.list',
  access: FOUNDER,
  refusals: {},
  input: z.object({}).strict(),
  output: providerTermsListSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { providerId: 'test-acquirer' } },
  ],
});

export const PAY_FOUNDER_ADMIN_PROVIDER_TERMS_HISTORY = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.providerTerms.history',
  kind: 'query',
  path: 'founderAdmin.providerTerms.history',
  access: FOUNDER,
  refusals: {},
  input: providerTermsHistoryInputSchema,
  output: z.array(providerTermsEventSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { providerId: 'test-acquirer', limit: 20 } },
    { verdict: 'refuse', input: { providerId: 'Test Acquirer' } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const PAY_FOUNDER_ADMIN_PROVIDER_TERMS_SET = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.providerTerms.set',
  kind: 'mutation',
  path: 'founderAdmin.providerTerms.set',
  access: FOUNDER,
  refusals: PROVIDER_TERMS_SET_REFUSALS,
  input: providerTermsSetInputSchema,
  output: providerTermsViewSchema,
  samples: [
    { verdict: 'accept', input: { ...SAMPLE_TERMS, expectedVersion: null, reason: 'TEST record the signed terms' } },
    {
      verdict: 'accept',
      input: { providerId: 'test-acquirer', fees: null, rounding: null, reserve: null, expectedVersion: 3, reason: 'TEST blank' },
    },
    { verdict: 'accept', input: { ...SAMPLE_TERMS, reserve: { kind: 'none' }, expectedVersion: 1, reason: 'TEST no reserve' } },
    { verdict: 'refuse', input: { ...SAMPLE_TERMS, expectedVersion: null } },
    { verdict: 'refuse', input: { ...SAMPLE_TERMS, fees: [], expectedVersion: null, reason: 'TEST empty' } },
    {
      verdict: 'refuse',
      input: {
        ...SAMPLE_TERMS,
        fees: [{ assetCode: 'USD', decimals: 2, percent: '2.9', fixed: 0.3 }],
        expectedVersion: null,
        reason: 'TEST number money',
      },
    },
    {
      verdict: 'refuse',
      input: {
        ...SAMPLE_TERMS,
        reserve: { kind: 'rolling', percent: '100.5', holdDays: 90, basis: 'gross' },
        expectedVersion: null,
        reason: 'TEST over 100',
      },
    },
    { verdict: 'refuse', input: { ...SAMPLE_TERMS, expectedVersion: null, reason: ' TEST padded ' } },
  ],
});

export const PAY_FOUNDER_ADMIN_PROVIDER_TERMS_QUOTE = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.providerTerms.quote',
  kind: 'query',
  path: 'founderAdmin.providerTerms.quote',
  access: FOUNDER,
  refusals: PROVIDER_TERMS_USE_REFUSALS,
  input: providerTermsQuoteInputSchema,
  output: providerTermsQuoteSchema,
  samples: [
    { verdict: 'accept', input: { providerId: 'test-acquirer', assetCode: 'USD', amount: '100.00' } },
    { verdict: 'refuse', input: { providerId: 'test-acquirer', assetCode: 'USD', amount: 100 } },
    { verdict: 'refuse', input: { providerId: 'test-acquirer', assetCode: 'USD', amount: '-1' } },
    { verdict: 'refuse', input: { providerId: 'test-acquirer', assetCode: 'usd', amount: '1' } },
  ],
});
