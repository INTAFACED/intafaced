import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { marketLifecycleAdmissionProofSchema } from './market-lifecycle-admission-proof.js';
import { orderSideSchema, timeInForceSchema } from './schemas.js';

const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are positive decimal strings with at most 18 decimal places');
const signedDecimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'offsets are signed decimal strings with at most 18 decimal places');

export const engineOrderTypeSchema = z.enum(['market', 'limit', 'stop', 'stop_limit']);

export const matchingSubmitBodySchema = z.object({
  orderId: z.string().guid(),
  accountId: z.string().min(1).max(128),
  type: engineOrderTypeSchema,
  side: orderSideSchema,
  qty: decimal,
  price: decimal.nullish(),
  stopPrice: decimal.nullish(),
  stopPx: decimal.nullish(),
  tif: timeInForceSchema,
  ocoSiblingId: z.string().guid().optional(),
  oco: z.boolean().optional(),
  takeProfit: decimal.nullish(),
  stopLoss: decimal.nullish(),
  stopLossLimit: decimal.nullish(),
  expireAt: z.string().min(1).optional(),
  sessionId: z.string().max(128).optional(),
  reduceOnly: z.boolean().optional(),
  postOnly: z.boolean().optional(),
  iceberg: z.boolean().optional(),
  displayQty: decimal.optional(),
  trail: decimal.nullish(),
  mark: decimal.nullish(),
  strike: decimal.nullish(),
  expiry: z.string().nullish(),
  minQty: decimal.nullish(),
  aon: z.boolean().optional(),
  peg: z.boolean().optional(),
  midpoint: z.boolean().optional(),
  relative: z.boolean().optional(),
  reference: decimal.nullish(),
  offset: signedDecimal.nullish(),
  auction: z.boolean().optional(),
  benchmark: z.boolean().optional(),
  collar: z.boolean().optional(),
  min: decimal.nullish(),
  max: decimal.nullish(),
  minNotional: decimal.nullish(),
  combo: z.boolean().optional(),
  legs: z
    .array(
      z.object({
        name: z.string().nullish(),
        ratio: signedDecimal.nullish(),
        strike: decimal.nullish(),
        expiry: z.string().nullish(),
      }),
    )
    .nullish(),
  lifecycleProof: marketLifecycleAdmissionProofSchema,
});

const matchingRejectedSchema = z.object({ code: z.string().min(1), message: z.string() });
const matchingFillSchema = z.object({
  sequence: z.number().int(),
  makerOrderId: z.string(),
  makerAccountId: z.string(),
  takerOrderId: z.string(),
  takerAccountId: z.string(),
  takerSide: orderSideSchema,
  price: signedDecimal,
  qty: decimal,
  legs: z.array(z.object({ symbol: z.string(), takerSide: orderSideSchema, qty: decimal, price: signedDecimal })).optional(),
});
const matchingRestingSchema = z
  .object({
    kind: z.enum(['book', 'stop']),
    orderId: z.string(),
    accountId: z.string(),
    side: orderSideSchema,
    price: signedDecimal,
    remaining: decimal,
    sequence: z.number().int(),
    version: z.number().int(),
  })
  .nullable();
const matchingCancellationSchema = z.object({
  orderId: z.string(),
  accountId: z.string(),
  remainingQty: decimal,
  sequence: z.number().int(),
  reason: z.string().min(1),
});

export const matchingSubmitReplySchema = z.object({
  accepted: z.boolean(),
  sequence: z.number().int().nullable(),
  fills: z.array(matchingFillSchema),
  resting: matchingRestingSchema,
  rejected: matchingRejectedSchema.nullable(),
  cancellations: z.array(matchingCancellationSchema),
  triggered: z.array(
    z.object({
      orderId: z.string(),
      sequence: z.number().int().nullable(),
      fills: z.array(matchingFillSchema),
      resting: matchingRestingSchema,
      cancellations: z.array(matchingCancellationSchema),
      rejected: matchingRejectedSchema.nullable(),
    }),
  ),
});

const SAMPLE_PROOF_SNAPSHOT = {
  marketId: 'BTC-USDT',
  ruleVersion: 'test.rules.v1',
  instrumentId: 'BTC-USDT',
  instrumentVersion: 'test.instrument.v1',
  state: 'OPEN',
  reasonCategory: 'NORMAL',
  reasonCode: 'trade.lifecycle.ready',
  effectiveAt: '2026-08-25T16:00:00.000Z',
  observedAt: '2026-08-25T16:00:00.000Z',
  lastGoodState: 'OPEN',
  allowedActions: ['PLACE', 'PLACE_POST_ONLY'],
  transitionId: 'test.transition',
  evidenceRefs: ['test.evidence'],
};
const SAMPLE_ORDER = {
  orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  accountId: 'desk',
  type: 'limit',
  side: 'buy',
  qty: '10',
  price: '100',
  tif: 'GTC',
  lifecycleProof: {
    action: 'PLACE',
    decision: 'ELIGIBLE',
    checkedAt: '2026-08-25T16:00:00.000Z',
    snapshotId: 'trade.lifecycle.snapshot:a934c96f1d538289f94b67756c7c5595ff49f20b4523d478444eb4b18db92cba',
    transitionId: 'test.transition',
    evidenceRefs: ['test.evidence'],
    snapshot: SAMPLE_PROOF_SNAPSHOT,
  },
};

export const MATCHING_SUBMIT_ORDER = defineProcedure({
  name: 'matching.orders.submit',
  service: 'svc-matching',
  transport: 'http',
  method: 'POST',
  path: '/markets/:marketId/orders',
  params: z.object({ marketId: z.string() }),
  access: { caller: 'service', callers: ['svc-trade', 'svc-execution'] },
  refusals: {},
  checks: {
    'matching.proof_binds_snapshot': {
      at: 'input.lifecycleProof',
      says: "the proof's action is one the snapshot allows; its checkedAt, transitionId and evidenceRefs equal the snapshot's; its snapshotId is the SHA-256 of the snapshot as parsed",
    },
    'matching.snapshot_actions_fit_state': {
      at: 'input.lifecycleProof.snapshot',
      says: "the snapshot's allowed actions are unique and permitted by its state (none in a no-action state; only risk-reducing ones when halted)",
    },
    'exchange.spine_id_clean': {
      at: ['marketId', 'ruleVersion', 'instrumentId', 'instrumentVersion', 'reasonCode', 'transitionId', 'evidenceRefs[]'].map(
        (field) => `input.lifecycleProof.snapshot.${field}`,
      ),
      says: 'an identifier has no leading or trailing space and no control character',
    },
  },
  input: matchingSubmitBodySchema,
  output: matchingSubmitReplySchema,
  samples: [
    { verdict: 'accept', input: SAMPLE_ORDER },
    { verdict: 'accept', input: { ...SAMPLE_ORDER, type: 'market', price: null, tif: 'IOC' } },
    {
      verdict: 'refuse',
      input: { orderId: 'ORD-0001', accountId: 'acct-desk', type: 'limit', side: 'buy', qty: '1', price: '1', tif: 'GTC' },
    },
    { verdict: 'refuse', input: { ...SAMPLE_ORDER, qty: '-1' } },
    {
      verdict: 'refuse',
      input: { ...SAMPLE_ORDER, lifecycleProof: { ...SAMPLE_ORDER.lifecycleProof, checkedAt: '2026-08-25T16:00:01.000Z' } },
      by: 'matching.proof_binds_snapshot',
    },
    {
      verdict: 'refuse',
      input: {
        ...SAMPLE_ORDER,
        lifecycleProof: {
          ...SAMPLE_ORDER.lifecycleProof,
          snapshot: { ...SAMPLE_PROOF_SNAPSHOT, state: 'HALTED', allowedActions: ['PLACE'] },
        },
      },
      by: 'matching.snapshot_actions_fit_state',
    },
    {
      verdict: 'refuse',
      input: {
        ...SAMPLE_ORDER,
        lifecycleProof: { ...SAMPLE_ORDER.lifecycleProof, snapshot: { ...SAMPLE_PROOF_SNAPSHOT, reasonCode: ' trade.lifecycle.ready' } },
      },
      by: 'exchange.spine_id_clean',
    },
  ],
});
