import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { kycTierSchema } from './identity.js';
import { withdrawalAllowanceInputSchema, withdrawalAllowanceSchema } from './withdrawal-allowance.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const assetId = z.string().min(1).max(16);

export const amount = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');

export const limitFiguresSchema = z.object({ perTx: amount, rolling24h: amount }).strict();

export const limitViewSchema = z
  .object({
    tier: kycTierSchema,
    assetId,
    limit: limitFiguresSchema.nullable(),
    version: z.number().int(),
    updatedAt: z.string(),
    updatedBy: z.string(),
  })
  .strict();

export const limit = z.number().int().min(1).max(200);

export const id = z.string().guid();

export const payload = z.record(z.string(), jsonValueSchema);

export const hash = z.string().regex(/^[0-9a-f]{64}$/);

export const stamp = z.string().datetime({ offset: true });

export const userIdSchema = z.string().min(1).max(128);

export const PAY_FOUNDER_ADMIN_LIMITS_LIST = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.limits.list',
  kind: 'query',
  path: 'founderAdmin.limits.list',
  access: { caller: 'founder' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: z.array(limitViewSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_FOUNDER_ADMIN_LIMITS_CUSTOMER = defineProcedure({
  ...base,
  name: 'pay.founderAdmin.limits.customer',
  kind: 'query',
  path: 'founderAdmin.limits.customer',
  access: { caller: 'founder' },
  refusals: { 'pay.guard_withdrawal_limit_unset': 'FORBIDDEN' },
  input: withdrawalAllowanceInputSchema,
  output: withdrawalAllowanceSchema,
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
