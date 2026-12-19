import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { subMerchantView, MAX_FEE_BPS, subMerchantSummaryView } from './pay-call-schemas.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_SUBMERCHANT_LIST = defineProcedure({
  ...base,
  name: 'pay.submerchant.list',
  kind: 'query',
  path: 'submerchant.list',
  access: { caller: 'scope', scope: 'pay:read', module: 'pay' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    limit: z.number().int().min(1).max(500).optional(),
  }),
  output: z.array(subMerchantView),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBMERCHANT_GET = defineProcedure({
  ...base,
  name: 'pay.submerchant.get',
  kind: 'query',
  path: 'submerchant.get',
  access: { caller: 'scope', scope: 'pay:read', module: 'pay' },
  refusals: {},
  input: z.object({ merchantId: z.string().guid() }),
  output: subMerchantView,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBMERCHANT_CREATE = defineProcedure({
  ...base,
  name: 'pay.submerchant.create',
  kind: 'mutation',
  path: 'submerchant.create',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({
    parentMerchantId: z.string().guid(),
    userId: z.string().min(1).max(128),
    pricing: z.object({ feeBps: z.number().int().min(0).max(MAX_FEE_BPS) }),
    settlingParty: z.string().min(1).max(64).optional(),
    settlementPrefs: z.record(z.string(), jsonValueSchema).optional(),
  }),
  output: subMerchantView,
  samples: [
    { verdict: 'accept', input: { parentMerchantId: '11111111-1111-4111-8111-111111111111', userId: 'USDC', pricing: { feeBps: 0 } } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBMERCHANT_SUMMARY = defineProcedure({
  ...base,
  name: 'pay.submerchant.summary',
  kind: 'query',
  path: 'submerchant.summary',
  access: { caller: 'scope', scope: 'pay:read', module: 'pay' },
  refusals: {},
  input: z
    .object({
      merchantId: z.string().guid(),
      recentPaymentsLimit: z.number().int().min(1).max(200).optional(),
      grantsLimit: z.number().int().min(1).max(200).optional(),
      recentPaymentsCursor: z.string().min(1).max(300).optional(),
    })
    .strict(),
  output: subMerchantSummaryView,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
