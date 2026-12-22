import { z } from 'zod';
import { guardSchema } from './actions/guard.js';
import { accountRefSchema, makeRef, parseRef, refSchema } from './actions/ref.js';
import { positiveDecimal } from './instruments.js';
import { defineProcedure, type Refusals } from './procedure.js';
import { asOf, isoTime, timeInForce, venuePreviewSchema } from './trade-venue-door.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const refusals: Refusals = Object.freeze({
  'trade.user_venue_off': 'SERVICE_UNAVAILABLE',
  'trade.venue_review_off': 'SERVICE_UNAVAILABLE',
  'trade.venue_unknown': 'NOT_FOUND',
  'trade.venue_request_invalid': 'BAD_REQUEST',
});

const owner = z.string().max(64);
const positionSide = z.enum(['long', 'short']);
const positionRefSchema = refSchema.refine((ref) => parseRef(ref)?.kind === 'position', 'not a position');

const refusedSchema = z.object({
  state: z.literal('refused'),
  code: z.string().min(1),
  message: z.string(),
  retryAfterSeconds: z.number().int().positive().nullable(),
});

export const venuePositionRefsSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    account: accountRefSchema,
    asOf: isoTime,
    positions: z.array(z.object({ ref: positionRefSchema, symbol: z.string(), side: positionSide, size: positiveDecimal })),
  }),
  refusedSchema,
]);
export type VenuePositionRefs = Extract<z.infer<typeof venuePositionRefsSchema>, { state: 'ready' }>;

export const reviewedOrderSchema = z
  .object({
    kind: z.literal('place_order'),
    symbol: z.string().min(1).max(64),
    side: z.enum(['buy', 'sell']),
    type: z.enum(['market', 'limit']),
    amount: positiveDecimal,
    price: positiveDecimal,
    timeInForce,
    reduceOnly: z.boolean(),
    clientOrderKey: z.string().min(1).max(200),
    builderFee: z.null(),
    label: z.string().max(36).nullable().optional(),
  })
  .strict();
export type ReviewedOrder = z.infer<typeof reviewedOrderSchema>;

const held = z.object({ side: positionSide, size: positiveDecimal }).nullable();
const pendingSchema = z.object({
  side: z.enum(['buy', 'sell']).nullable(),
  size: positiveDecimal.nullable(),
  startedAt: isoTime,
  resolvesBy: isoTime.nullable(),
  blocks: z.boolean(),
});

export const venueReviewSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    order: reviewedOrderSchema,
    guard: guardSchema,
    preview: asOf(venuePreviewSchema),
    price: z.object({ best: positiveDecimal.nullable(), asOf: isoTime }),
    position: z.object({ before: held, after: held }),
    pending: pendingSchema.nullable(),
  }),
  refusedSchema,
]);
export type VenueReview = z.infer<typeof venueReviewSchema>;
export type VenueReviewReady = Extract<VenueReview, { state: 'ready' }>;

const inReady = (fields: readonly string[]) => fields.map((field) => `output|0.${field}`);
const ADDRESS_SAYS = 'an address this app writes: its kind, then its parts, each percent-encoded';
const POSITIVE_SAYS = 'an exact decimal above zero';
const PREVIEW_AMOUNTS = [
  'lock.amount',
  'venueFee|0.value.amount',
  'builderFee|0.value.amount',
  'builderFeeBps',
  'rates.makerFeeBps|0.value',
  'rates.takerFeeBps|0.value',
  'fill|0.value.amount',
  'fill|0.value.averagePrice',
  'atTrigger.holds|0.value',
  'perpetual.initialMargin|0.value',
  'perpetual.liquidationPrice|0.value',
  'perpetual.riskTier.maintenanceRate',
];

const OWNER = '0x1111111111111111111111111111111111111111';
const TARGET = makeRef({ kind: 'market', venue: 'test-venue-sim', symbol: 'ETH-PERP' });
const ORDER = {
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'limit',
  amount: '0.1',
  price: '2000',
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${OWNER}:ETH-PERP:1`,
  builderFee: null,
} as const satisfies ReviewedOrder;

export const VENUE_REVIEW_POSITIONS = defineProcedure({
  ...base,
  name: 'trade.venueReview.positions',
  kind: 'query',
  path: 'venueReview.positions',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals,
  input: z.object({ owner, venueId: z.string().max(64).optional() }),
  output: venuePositionRefsSchema,
  outputChecks: {
    position_addressed: { at: inReady(['positions[].ref']), says: ADDRESS_SAYS },
    size_positive: { at: inReady(['positions[].size']), says: POSITIVE_SAYS },
  },
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: { owner: 7 } },
  ],
});

export const VENUE_REVIEW_QUOTE = defineProcedure({
  ...base,
  name: 'trade.venueReview.quote',
  kind: 'mutation',
  path: 'venueReview.quote',
  access: { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' },
  refusals,
  input: z.object({ owner, target: refSchema, order: reviewedOrderSchema }),
  output: venueReviewSchema,
  checks: {
    target_addressed: { at: 'input.target', says: ADDRESS_SAYS },
    order_positive: { at: ['input.order.amount', 'input.order.price'], says: POSITIVE_SAYS },
  },
  outputChecks: {
    guard_holds: { at: inReady(['guard']), says: 'the target is on the same account, and the deadline is after the quote' },
    target_addressed: { at: inReady(['guard.target.ref']), says: ADDRESS_SAYS },
    amounts_positive: {
      at: inReady([
        'order.amount',
        'order.price',
        'guard.size',
        'guard.worstPrice',
        'price.best',
        'position.before.size',
        'position.after.size',
        'pending.size',
      ]),
      says: POSITIVE_SAYS,
    },
    amounts_exact: { at: inReady(PREVIEW_AMOUNTS.map((field) => `preview.value.${field}`)), says: 'an exact decimal, never below zero' },
  },
  samples: [
    { verdict: 'accept', input: { owner: OWNER, target: TARGET, order: ORDER } },
    { verdict: 'refuse', input: { owner: OWNER, target: 'ETH-PERP', order: ORDER }, by: 'target_addressed' },
    { verdict: 'refuse', input: { owner: OWNER, target: TARGET, order: { ...ORDER, amount: '0' } }, by: 'order_positive' },
    { verdict: 'refuse', input: { owner: OWNER, target: TARGET, order: { ...ORDER, amount: 0.1 } } },
    { verdict: 'refuse', input: { owner: OWNER, target: TARGET, order: { ...ORDER, trigger: null } } },
  ],
});
