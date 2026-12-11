import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import {
  payPageSchema,
  paySettlementDetailViewSchema,
  paySettlementListInputSchema,
  paySettlementViewSchema,
  paySettlementLinesInputSchema,
  paySettlementLineSchema,
  paySettlementClearingSchema,
} from './pay-merchant-reads.js';
import { assetIdSchema } from './pay-call-schemas.js';
import { payPayoutLifecycleInputSchema, payPayoutLifecycleSchema } from './pay-portal-reads.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_SETTLEMENT_LIST = defineProcedure({
  ...base,
  name: 'pay.settlement.list',
  kind: 'query',
  path: 'settlement.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: paySettlementListInputSchema,
  output: payPageSchema(paySettlementDetailViewSchema),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_GET = defineProcedure({
  ...base,
  name: 'pay.settlement.get',
  kind: 'query',
  path: 'settlement.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ settlementId: z.string().guid() }),
  output: paySettlementDetailViewSchema,
  samples: [
    { verdict: 'accept', input: { settlementId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_RELEASE = defineProcedure({
  ...base,
  name: 'pay.settlement.release',
  kind: 'mutation',
  path: 'settlement.release',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({ settlementId: z.string().guid(), reason: z.string().min(1) }),
  output: paySettlementViewSchema,
  samples: [
    { verdict: 'accept', input: { settlementId: '11111111-1111-4111-8111-111111111111', reason: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_LINES = defineProcedure({
  ...base,
  name: 'pay.settlement.lines',
  kind: 'query',
  path: 'settlement.lines',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: paySettlementLinesInputSchema,
  output: payPageSchema(paySettlementLineSchema),
  samples: [
    { verdict: 'accept', input: { settlementId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_CLEARING = defineProcedure({
  ...base,
  name: 'pay.settlement.clearing',
  kind: 'query',
  path: 'settlement.clearing',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ merchantId: z.string().guid(), assetId: assetIdSchema.optional() }),
  output: paySettlementClearingSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_LIFECYCLE = defineProcedure({
  ...base,
  name: 'pay.settlement.lifecycle',
  kind: 'query',
  path: 'settlement.lifecycle',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: payPayoutLifecycleInputSchema,
  output: payPayoutLifecycleSchema,
  outputChecks: {
    pay_lifecycle_event_holds: { at: 'output.events[]', says: 'A lifecycle event names a timestamp only when the time is known' },
  },
  samples: [
    { verdict: 'accept', input: { settlementId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_RUN = defineProcedure({
  ...base,
  name: 'pay.settlement.run',
  kind: 'mutation',
  path: 'settlement.run',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {
    'pay.fee_bps_unset': 'PRECONDITION_FAILED',
    'pay.fee_exceeds_gross': 'BAD_REQUEST',
    'pay.merchant_not_found': 'NOT_FOUND',
    'pay.webhook_invalid': 'UNAUTHORIZED',
  },
  input: z.object({ merchantId: z.string().guid(), window: z.string().min(1), assetId: assetIdSchema }),
  output: paySettlementViewSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', window: '2026-11-30', assetId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SETTLEMENT_PAYOUT = defineProcedure({
  ...base,
  name: 'pay.settlement.payout',
  kind: 'mutation',
  path: 'settlement.payout',
  access: { caller: 'scope', scope: 'pay:payout', module: 'pay' },
  refusals: {},
  input: z.object({
    settlementId: z.string().guid(),
    railId: z.string().min(1),
    destination: z.object({ kind: z.string().min(1), ref: z.string().min(1) }).optional(),
  }),
  output: paySettlementViewSchema,
  samples: [
    { verdict: 'accept', input: { settlementId: '11111111-1111-4111-8111-111111111111', railId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
