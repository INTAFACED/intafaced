import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { assetIdSchema } from './asset-id.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const offerState = z.enum(['offered', 'not_offered', 'not_known']);

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const MISSING = 'missing' as const;

export const appSide = z.union([amountString, z.literal(MISSING)]);

export const NOT_KNOWN = 'not known' as const;

export const known = z.union([amountString, z.literal(NOT_KNOWN)]);

export const signed = z.union([z.string().regex(/^-?\d+(\.\d{1,18})?$/), z.literal(NOT_KNOWN)]);

export const fundingKind = z.enum(['fund', 'defund', 'auto_reload']);

export const fundingRequestOutput = z.object({
  clientRequestId: z.string(),
  kind: fundingKind,
  assetId: assetIdSchema,
  amount: amountString,
  threshold: amountString.nullable(),
  partnerRef: z.string(),
  createdAt: z.string(),
});

export const partyOutput = z.object({
  handle: z.string().nullable(),
  reason: z.literal('handle_unresolved').nullable(),
});

export const BANK_OPS_CARD_PROGRAMME_FUNDING = defineProcedure({
  ...base,
  name: 'bank.ops.cardProgrammeFunding',
  kind: 'query',
  path: 'ops.cardProgrammeFunding',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    test: z.boolean(),
    fundingAssetId: z.string().min(1),
    offers: z.object({ fund: offerState, defund: offerState, auto_reload: offerState }),
    rows: z.array(
      z.object({
        assetId: assetIdSchema,
        appHeld: appSide,
        appCaptured: appSide,
        appFigure: appSide,
        partnerFigure: known,
        partnerAsOf: z.string().min(1),
        partnerState: z.enum(['known', 'stale', 'unknown']),
        difference: signed,
        status: z.enum(['matches', 'break', 'missing', 'not_known']),
        fundingRate: known,
        fundingRateAsOf: z.string().min(1),
        appFigureInFunding: known,
      }),
    ),
    requests: z.array(fundingRequestOutput),
  }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_OPS_POOL_TOTALS = defineProcedure({
  ...base,
  name: 'bank.ops.poolTotals',
  kind: 'query',
  path: 'ops.poolTotals',
  access: { caller: 'anyScope', scopes: ['admin:read', 'admin:treasury'] },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    asOf: z.string(),
    pools: z.array(
      z.object({
        poolId: z.string(),
        assetId: assetIdSchema,
        amountHeld: amountString.nullable(),
        amountReason: z.enum(['ledger_unavailable']).nullable(),
        depositorCount: z.number().int().nonnegative(),
        utilisation: z.null(),
        utilisationReason: z.literal('utilisation_not_recorded'),
      }),
    ),
  }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_OPS_CARD_PROGRAMME = defineProcedure({
  ...base,
  name: 'bank.ops.cardProgramme',
  kind: 'query',
  path: 'ops.cardProgramme',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({ from: z.string().optional(), to: z.string().optional() }),
  output: z.object({
    simulated: z.boolean(),
    issued: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    frozen: z.number().int().nonnegative(),
    days: z.array(
      z.object({
        day: z.string(),
        volume: z.array(z.object({ assetId: assetIdSchema, amount: amountString })),
        declines: z.number().int().nonnegative(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_BUSINESS_APPROVALS = defineProcedure({
  ...base,
  name: 'bank.ops.businessApprovals',
  kind: 'query',
  path: 'ops.businessApprovals',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({
    status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
    limit: z.number().int().optional(),
    cursor: z.string().optional(),
  }),
  output: z.object({
    approvals: z.array(
      z.object({
        businessId: z.string().guid(),
        amount: amountString,
        assetId: assetIdSchema,
        ageSeconds: z.number().int().nonnegative(),
        makerHandle: z.string().nullable(),
        makerHandleReason: z.enum(['handle_unresolved']).nullable(),
        rule: amountString,
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_FAILED_TRANSFERS = defineProcedure({
  ...base,
  name: 'bank.ops.failedTransfers',
  kind: 'query',
  path: 'ops.failedTransfers',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({
    windowHours: z.number().int().optional(),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  output: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        kind: z.literal('standing_order'),
        amount: amountString,
        assetId: assetIdSchema,
        status: z.literal('rejected'),
        rejectionCode: z.string(),
        reason: z.string(),
        attemptedAt: z.string(),
        sender: partyOutput,
        receiver: partyOutput,
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_TRANSFER_DETAIL = defineProcedure({
  ...base,
  name: 'bank.ops.transferDetail',
  kind: 'query',
  path: 'ops.transferDetail',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ id: z.string() }),
  output: z.object({
    id: z.string(),
    kind: z.enum(['standing_order', 'one_off']),
    senderUserId: z.string(),
    receiverUserId: z.string(),
    amount: amountString,
    assetId: assetIdSchema,
    status: z.string(),
    rejectionCode: z.string().nullable(),
    reason: z.string().nullable(),
    ledgerTxId: z.string().nullable(),
    scheduleId: z.string().nullable(),
    occurrence: z.number().int().nullable(),
    attemptedAt: z.string(),
    settledAt: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { id: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const id = z.object({ disputeId: z.string().guid() });

export const DISPUTE_STATES = ['opened', 'representment', 'arbitration', 'closed'] as const;

export const state = z.enum(DISPUTE_STATES);

export const DISPUTE_OUTCOMES = ['cardholder', 'merchant'] as const;

export const DISPUTE_CLOSURES = [...DISPUTE_OUTCOMES, 'withdrawn'] as const;

export const LOSS_BEARERS = ['partner', 'programme', 'cardholder'] as const;

export const summary = z.object({
  id: z.string().guid(),
  caseKey: z.string(),
  cardId: z.string().guid(),
  userId: z.string(),
  authorizationRef: z.string(),
  assetId: assetIdSchema,
  amount: amountString,
  reason: z.string(),
  state,
  test: z.boolean(),
  provisionalCredit: z.object({
    state: z.enum(['none', 'asked', 'credited']),
    amount: amountString.nullable(),
    partnerRef: z.string().nullable(),
    at: z.string().nullable(),
  }),
  decision: z
    .object({
      outcome: z.enum(DISPUTE_CLOSURES),
      reason: z.string().nullable(),
      lossStatus: z.enum(['reported', 'not_known']),
      lossBearer: z.enum(LOSS_BEARERS).nullable(),
      lossTerms: z.string().nullable(),
      creditSettlement: z.enum(['final', 'reversed']).nullable(),
      creditSettlementPartnerRef: z.string().nullable(),
      closedAt: z.string(),
    })
    .nullable(),
  createdAt: z.string(),
});

export const DISPUTE_EVENT_KINDS = ['opened', 'evidence', 'representment', 'arbitration', 'provisional_credit', 'closed'] as const;

export const disputeCase = summary.extend({
  cap: amountString.nullable(),
  events: z.array(
    z.object({
      sequence: z.number().int().positive(),
      kind: z.enum(DISPUTE_EVENT_KINDS),
      fromState: state.nullable(),
      toState: state,
      actor: z.string(),
      detail: z.string().nullable(),
      afterSubmission: z.boolean(),
      at: z.string(),
    }),
  ),
});

export const BANK_OPS_CARD_DISPUTE_EVIDENCE = defineProcedure({
  ...base,
  name: 'bank.ops.cardDisputeEvidence',
  kind: 'mutation',
  path: 'ops.cardDisputeEvidence',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: id.extend({ stepKey: z.string(), description: z.string() }).strict(),
  output: disputeCase,
  samples: [
    { verdict: 'accept', input: { disputeId: '22222222-2222-4222-8222-222222222222', stepKey: 'placeholder', description: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_CARD_DISPUTE_REPRESENTMENT = defineProcedure({
  ...base,
  name: 'bank.ops.cardDisputeRepresentment',
  kind: 'mutation',
  path: 'ops.cardDisputeRepresentment',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: id.extend({ stepKey: z.string(), description: z.string() }).strict(),
  output: disputeCase,
  samples: [
    { verdict: 'accept', input: { disputeId: '22222222-2222-4222-8222-222222222222', stepKey: 'placeholder', description: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_CARD_DISPUTE_ARBITRATION = defineProcedure({
  ...base,
  name: 'bank.ops.cardDisputeArbitration',
  kind: 'mutation',
  path: 'ops.cardDisputeArbitration',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: id.extend({ stepKey: z.string() }).strict(),
  output: disputeCase,
  samples: [
    { verdict: 'accept', input: { disputeId: '22222222-2222-4222-8222-222222222222', stepKey: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_CARD_DISPUTE_CREDIT = defineProcedure({
  ...base,
  name: 'bank.ops.cardDisputeCredit',
  kind: 'mutation',
  path: 'ops.cardDisputeCredit',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: id.strict(),
  output: disputeCase,
  samples: [
    { verdict: 'accept', input: { disputeId: '22222222-2222-4222-8222-222222222222' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_CARD_DISPUTE_DECIDE = defineProcedure({
  ...base,
  name: 'bank.ops.cardDisputeDecide',
  kind: 'mutation',
  path: 'ops.cardDisputeDecide',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: id.extend({ outcome: z.enum(DISPUTE_OUTCOMES), reason: z.string().optional() }).strict(),
  output: disputeCase,
  samples: [
    { verdict: 'accept', input: { disputeId: '22222222-2222-4222-8222-222222222222', outcome: 'cardholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const setting = z
  .object({ value: jsonValueSchema, version: z.number().int(), updatedBy: z.string(), updatedAt: z.string() })
  .nullable();

export const settings = z.object({ programme: setting, product: setting, bin: setting, fees: setting, threeds: setting });

export const assetId = z.string().regex(/^[A-Z0-9]{2,16}$/);

export const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const ruleParamsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('amount_above'), assetId, amount: decimal }).strict(),
  z.object({ kind: z.literal('merchant_category'), category: z.string().trim().min(1).max(64) }).strict(),
  z.object({ kind: z.literal('channel'), channel: z.enum(['card-present', 'online', 'contactless', 'atm', 'foreign']) }).strict(),
]);

export const rule = z.object({
  id: z.string().guid(),
  ruleKey: z.string(),
  version: z.number().int(),
  name: z.string(),
  params: ruleParamsSchema,
  words: z.string(),
  state: z.enum(['shadow', 'active', 'retired']),
  shadow: z.object({ evaluated: z.number().int(), wouldDecline: z.number().int(), at: z.string() }),
  createdBy: z.string(),
  createdAt: z.string(),
  promotedAt: z.string().nullable(),
  retiredAt: z.string().nullable(),
});

export const staff = z.object({
  userId: z.string(),
  email: z.string(),
  role: z.enum(['manager', 'viewer']),
  assignedBy: z.string(),
  assignedAt: z.string(),
});

export const cardholder = z.object({
  id: z.string().guid(),
  kind: z.enum(['individual', 'business']),
  name: z.string(),
  email: z.string().nullable(),
  country: z.string(),
  userId: z.string().nullable(),
  beneficialOwners: z.array(z.object({ name: z.string(), email: z.string() })),
  status: z.enum(['verified', 'review']),
  gap: z.string().nullable(),
  gapCode: z.string().nullable(),
  screening: z.enum(['clear', 'listed']),
  screenedAt: z.string(),
  test: z.boolean(),
  createdAt: z.string(),
});

export const cardRef = z.object({
  id: z.string().guid(),
  panTail: z.string(),
  status: z.string(),
  assetId: assetIdSchema,
  test: z.boolean(),
});

export const amount = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const report = z.object({
  day: z.string(),
  asOf: z.string(),
  test: z.boolean(),
  assets: z.array(z.object({ assetId: assetIdSchema, approved: z.number().int(), approvedVolume: amount, declined: z.number().int() })),
  totals: z.object({ approved: z.number().int(), declined: z.number().int() }),
});

export const BANK_OPS_CARD_PROGRAMME_DESK = defineProcedure({
  ...base,
  name: 'bank.ops.cardProgrammeDesk',
  kind: 'query',
  path: 'ops.cardProgrammeDesk',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    test: z.boolean(),
    programme: z.object({ id: z.string(), displayName: z.string(), simulated: z.boolean() }),
    settings,
    checklist: z.array(z.object({ id: z.string(), label: z.string(), done: z.boolean(), blocker: z.string().nullable() })),
    rules: z.array(rule),
    staff: z.array(staff),
    audit: z.array(
      z.object({
        id: z.string(),
        actor: z.string(),
        action: z.string(),
        target: z.string(),
        before: z.string().nullable(),
        after: z.string().nullable(),
        at: z.string(),
      }),
    ),
    reviewQueue: z.array(cardholder),
    cardholders: z.array(cardholder.extend({ cards: z.array(cardRef) })),
    decisionLog: z.array(
      z.object({
        id: z.string().guid(),
        cardId: z.string().guid(),
        panTail: z.string(),
        assetId: assetIdSchema,
        amount,
        channel: z.string(),
        merchantCategory: z.string().nullable(),
        decision: z.enum(['approved', 'declined']),
        declineCode: z.string().nullable(),
        status: z.string(),
        decidedAt: z.string(),
        test: z.boolean(),
      }),
    ),
    report,
    exemptions: z.number().int(),
    simulator: z.boolean(),
    screeningListSet: z.boolean(),
  }),
  samples: [{ verdict: 'accept' }],
});
