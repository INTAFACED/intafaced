import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const CARD_CATEGORIES = [
  'gambling',
  'cash_like',
  'adult',
  'travel',
  'entertainment',
  'online_shopping',
  'groceries',
  'fuel',
] as const;

export const CARD_CONTROL_KINDS = ['category', 'merchant', 'country'] as const;

export const cardControlsOutput = z.object({
  categories: z.array(z.enum(CARD_CATEGORIES)),
  controls: z.array(z.object({ id: z.string(), kind: z.enum(CARD_CONTROL_KINDS), value: z.string(), createdAt: z.string() })),
  history: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['active', 'frozen', 'closed']),
      actor: z.enum(['owner', 'holder', 'operator', 'system']),
      at: z.string(),
    }),
  ),
});

export const shippingAddressInput = z.object({
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(120),
  region: z.string().trim().max(120).optional(),
  postalCode: z.string().trim().min(1).max(32),
  country: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/),
});

export const stepUpApprovalField = z.string().min(1).max(128).optional();

export const deliveryOutput = z.object({
  cardId: z.string(),
  state: z.enum(['ordered', 'produced', 'shipped', 'delivered']),
  designId: z.string().nullable(),
  designName: z.string().nullable(),
  speed: z.string(),
  estimateDays: z.number().int(),
  orderedAt: z.string(),
  expectedBy: z.string(),
  carrier: z.string().nullable(),
  trackingRef: z.string().nullable(),
  notConnected: z.enum(['hardware']).nullable(),
  address: z.object({
    name: z.string(),
    line1: z.string(),
    line2: z.string().nullable(),
    city: z.string(),
    region: z.string().nullable(),
    postalCode: z.string(),
    country: z.string(),
  }),
  history: z.array(
    z.object({
      address: z.object({
        name: z.string(),
        line1: z.string(),
        line2: z.string().nullable(),
        city: z.string(),
        region: z.string().nullable(),
        postalCode: z.string(),
        country: z.string(),
      }),
      changedAt: z.string(),
    }),
  ),
});

export const cardOutput = z.object({
  id: z.string(),
  assetId: assetIdSchema,
  settlementAssetId: z.string(),
  issuer: z.string(),
  simulated: z.boolean(),
  panTail: z.string(),
  status: z.enum(['active', 'inactive', 'frozen', 'closed']),
  cashbackBps: z.number().int(),
  perAuthorizationLimit: amountString,
  dailyLimit: amountString.nullable(),
  monthlyLimit: amountString.nullable(),
  cashLimit: amountString.nullable(),
  online: z.boolean(),
  contactless: z.boolean(),
  atm: z.boolean(),
  abroad: z.boolean(),
  cardType: z.enum(['virtual', 'physical']),
  shippingAddress: z
    .object({
      name: z.string(),
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      region: z.string().nullable(),
      postalCode: z.string(),
      country: z.string(),
    })
    .nullable(),
  usesAllowed: z.number().int().nullable(),
  designId: z.string().nullable(),
  deliverySpeed: z.string().nullable(),
  replacesCardId: z.string().nullable(),
  replacedByCardId: z.string().nullable(),
});

export const CARD_TIERS = ['none', 'standard', 'metal', 'obsidian'] as const;

export const CARD_CUSTODY_MODES = ['partner_holds', 'wallet_pull'] as const;

export const decimalOrNull = z
  .string()
  .regex(/^\d+(\.\d{1,18})?$/)
  .nullable();

export const NOT_USED_FOR_CARDS = ['trading', 'agent'] as const;

export const payFromOutput = z.object({
  test: z.boolean(),
  custodyMode: z.enum(CARD_CUSTODY_MODES).nullable(),
  settlementAssetId: z.string().nullable(),
  assets: z.array(
    z.object({
      assetId: assetIdSchema,
      state: z.enum(['offered', 'not_offered', 'not_known', 'not_listed']),
      partnerBalance: decimalOrNull,
      rate: decimalOrNull,
      rateAsOf: z.string().nullable(),
    }),
  ),
  order: z.array(z.string()).nullable(),
  notUsedForCards: z.array(z.enum(NOT_USED_FOR_CARDS)),
});

export const DELIVERY_SPEEDS = ['standard', 'express', 'signed'] as const;

export const threeDSChallengeOutput = z.object({
  id: z.string(),
  cardId: z.string(),
  challengeRef: z.string(),
  amount: z.string(),
  merchant: z.string().nullable(),
  merchantCountry: z.string().nullable(),
  state: z.enum(['open', 'approved', 'locked']),
  triesLeft: z.number().int().nullable(),
  authorizationId: z.string().nullable(),
  decision: z.enum(['approved', 'declined']).nullable(),
  declineCode: z.string().nullable(),
  createdAt: z.string(),
  testCode: z.string().nullable(),
});

export const fraudReportOutput = z.object({
  id: z.string(),
  cardId: z.string(),
  authorizationId: z.string(),
  state: z.literal('open'),
  createdAt: z.string(),
});

export const partnerFiguresOutput = z
  .object({
    test: z.boolean(),
    mode: z.enum(['partner_holds', 'wallet_pull']).nullable(),
    assetId: assetIdSchema,
    available: z.string().nullable(),
    held: z.string().nullable(),
  })
  .strict();

export const partnerHoldReportOutput = z
  .object({
    test: z.boolean(),
    partnerRef: z.string(),
    mode: z.enum(['partner_holds', 'wallet_pull']),
    status: z.enum(['held', 'captured', 'released', 'expired']),
    amount: z.string(),
    captured: z.string(),
    released: z.string(),
    refunded: z.string(),
    open: z.string(),
    expiresAt: z.string().nullable(),
    assetId: assetIdSchema.optional(),
    conversion: z
      .object({ settlementAssetId: z.string(), settlementAmount: z.string(), rate: z.string(), rateAsOf: z.string() })
      .strict()
      .optional(),
  })
  .strict();

export const BANK_CARDS_PROGRAMME = defineProcedure({
  ...base,
  name: 'bank.cards.programme',
  kind: 'query',
  path: 'cards.programme',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ id: z.string(), simulated: z.boolean(), displayName: z.string() }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_CARDS_CONTROLS_GET = defineProcedure({
  ...base,
  name: 'bank.cards.controls.get',
  kind: 'query',
  path: 'cards.controls.get',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid() }),
  output: cardControlsOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_CONTROLS_BLOCK = defineProcedure({
  ...base,
  name: 'bank.cards.controls.block',
  kind: 'mutation',
  path: 'cards.controls.block',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), kind: z.enum(CARD_CONTROL_KINDS), value: z.string().min(1).max(64) }),
  output: cardControlsOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', kind: 'category', value: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_CONTROLS_LIFT = defineProcedure({
  ...base,
  name: 'bank.cards.controls.lift',
  kind: 'mutation',
  path: 'cards.controls.lift',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), controlId: z.string().guid() }),
  output: cardControlsOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', controlId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_AUTHORIZATIONS = defineProcedure({
  ...base,
  name: 'bank.cards.authorizations',
  kind: 'query',
  path: 'cards.authorizations',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(
    z.object({
      id: z.string(),
      authorizationRef: z.string(),
      amount: amountString,
      merchantCategory: z.string().nullable(),
      merchant: z.string().nullable(),
      merchantCountry: z.string().nullable(),
      channel: z.enum(['card-present', 'online', 'contactless', 'atm', 'foreign']),
      recurring: z.boolean(),
      decision: z.enum(['approved', 'declined']),
      declineCode: z.string().nullable(),
      status: z.string(),
      refund: z.object({ amount: amountString, status: z.enum(['pending', 'settled', 'rejected']), at: z.string() }).nullable(),
      heldBy: z.enum(['ledger', 'partner']),
      payFrom: z
        .object({
          order: z.array(z.string()),
          assetId: assetIdSchema.nullable(),
          captured: amountString.nullable(),
          returned: amountString.nullable(),
        })
        .nullable(),
      decidedAt: z.string(),
      conversion: z
        .object({
          settlementAssetId: z.string(),
          settlementAmount: amountString,
          rate: amountString,
          rateQuality: z.string(),
          rateAsOf: z.string(),
        })
        .nullable(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_RECURRING = defineProcedure({
  ...base,
  name: 'bank.cards.recurring',
  kind: 'query',
  path: 'cards.recurring',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), limit: z.number().int().min(1).max(200).optional() }),
  output: z.array(
    z.object({
      merchant: z.string().nullable(),
      merchantCountry: z.string().nullable(),
      payments: z.number().int(),
      firstAt: z.string(),
      lastAt: z.string(),
      lastAmount: amountString,
    }),
  ),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_USES = defineProcedure({
  ...base,
  name: 'bank.cards.uses',
  kind: 'query',
  path: 'cards.uses',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid() }),
  output: z.object({ cardId: z.string(), usesAllowed: z.number().int().nullable(), usesMade: z.number().int() }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_UPDATE_SHIPPING = defineProcedure({
  ...base,
  name: 'bank.cards.updateShipping',
  kind: 'mutation',
  path: 'cards.updateShipping',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    requestId: z.string().guid(),
    address: shippingAddressInput,
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: deliveryOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        cardId: '11111111-1111-4111-8111-111111111111',
        requestId: '11111111-1111-4111-8111-111111111111',
        address: { name: 'USDC', line1: 'USDC', city: 'USDC', postalCode: 'USDC', country: 'en' },
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_DELIVERY = defineProcedure({
  ...base,
  name: 'bank.cards.delivery',
  kind: 'query',
  path: 'cards.delivery',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid() }),
  output: deliveryOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_ACTIVATE = defineProcedure({
  ...base,
  name: 'bank.cards.activate',
  kind: 'mutation',
  path: 'cards.activate',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), stepUpApprovalId: stepUpApprovalField }),
  output: cardOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_REPLACE = defineProcedure({
  ...base,
  name: 'bank.cards.replace',
  kind: 'mutation',
  path: 'cards.replace',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    replacementId: z.string().guid(),
    reason: z.enum(['lost', 'stolen', 'damaged']),
  }),
  output: cardOutput,
  samples: [
    {
      verdict: 'accept',
      input: { cardId: '11111111-1111-4111-8111-111111111111', replacementId: '11111111-1111-4111-8111-111111111111', reason: 'lost' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_CASHBACK = defineProcedure({
  ...base,
  name: 'bank.cards.cashback',
  kind: 'query',
  path: 'cards.cashback',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    tier: z.enum(CARD_TIERS),
    rateBps: z.number().int().nullable(),
    assetId: assetIdSchema,
    rates: z.array(z.object({ tier: z.enum(CARD_TIERS), bps: z.number().int() })),
    paid: amountString,
    unpaid: amountString,
    refused: amountString,
    toWallet: amountString,
    payments: z.array(
      z.object({
        authorizationId: z.string(),
        cardId: z.string(),
        amount: amountString,
        status: z.string(),
        rejectionCode: z.string().nullable(),
        ledgerTxId: z.string().nullable(),
        paidBy: z.enum(['ledger', 'wallet']),
        announced: z.boolean(),
      }),
    ),
    paying: z.boolean(),
    simulated: z.boolean(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_CARDS_PAY_FROM = defineProcedure({
  ...base,
  name: 'bank.cards.payFrom',
  kind: 'query',
  path: 'cards.payFrom',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: payFromOutput,
  samples: [{ verdict: 'accept' }],
});

export const BANK_CARDS_SET_PAY_FROM_ORDER = defineProcedure({
  ...base,
  name: 'bank.cards.setPayFromOrder',
  kind: 'mutation',
  path: 'cards.setPayFromOrder',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z
    .object({
      assetIds: z
        .array(z.string().regex(/^[A-Z0-9]{2,16}$/))
        .min(1)
        .max(50),
    })
    .strict(),
  output: payFromOutput,
  samples: [
    { verdict: 'accept', input: { assetIds: ['USDC'] } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_CATALOGUE = defineProcedure({
  ...base,
  name: 'bank.cards.catalogue',
  kind: 'query',
  path: 'cards.catalogue',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/),
  }),
  output: z.object({
    programme: z.object({ id: z.string(), simulated: z.boolean(), displayName: z.string() }),
    network: z.string(),
    country: z.string(),
    eligible: z.boolean(),
    reason: z.string().nullable(),
    countries: z.array(z.string()),
    products: z.array(z.object({ type: z.enum(['virtual', 'physical']), held: z.number().int(), limit: z.number().int() })),
    terms: z.object({
      version: z.string(),
      text: z.string(),
      textHash: z.string(),
      acceptance: z.object({ id: z.string(), version: z.string(), acceptedAt: z.string() }).nullable(),
    }),
    designs: z.array(z.object({ id: z.string(), name: z.string() })),
    speeds: z.array(z.object({ speed: z.enum(DELIVERY_SPEEDS), days: z.number().int() })),
    deliveryCountries: z.array(z.string()),
  }),
  samples: [
    { verdict: 'accept', input: { country: 'en' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_ACCEPT_TERMS = defineProcedure({
  ...base,
  name: 'bank.cards.acceptTerms',
  kind: 'mutation',
  path: 'cards.acceptTerms',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ termsVersion: z.string().min(1).max(64), textHash: z.string().min(1).max(100) }),
  output: z.object({ id: z.string(), version: z.string(), acceptedAt: z.string() }),
  samples: [
    { verdict: 'accept', input: { termsVersion: 'USDC', textHash: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_ORDER = defineProcedure({
  ...base,
  name: 'bank.cards.order',
  kind: 'mutation',
  path: 'cards.order',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/),
    termsVersion: z.string().min(1).max(64),
    assetId: assetIdSchema.min(1).max(16),
    perAuthorizationLimit: amountString,
    cardType: z.enum(['virtual', 'physical']),
    usesAllowed: z.number().int().min(1).max(1000).nullable().optional(),
    designId: z.string().min(1).max(32).optional(),
    deliverySpeed: z.enum(DELIVERY_SPEEDS).optional(),
    shippingAddress: shippingAddressInput.optional(),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: cardOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        cardId: '11111111-1111-4111-8111-111111111111',
        country: 'en',
        termsVersion: 'USDC',
        assetId: 'USDC',
        perAuthorizationLimit: '1',
        cardType: 'virtual',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_THREE_DS_LIST = defineProcedure({
  ...base,
  name: 'bank.cards.threeDS.list',
  kind: 'query',
  path: 'cards.threeDS.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid() }),
  output: z.object({ challenges: z.array(threeDSChallengeOutput) }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_THREE_DS_ANSWER = defineProcedure({
  ...base,
  name: 'bank.cards.threeDS.answer',
  kind: 'mutation',
  path: 'cards.threeDS.answer',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    challengeId: z.string().guid(),
    code: z
      .string()
      .regex(/^\d{4,8}$/)
      .optional(),
  }),
  output: threeDSChallengeOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', challengeId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_FRAUD_LIST = defineProcedure({
  ...base,
  name: 'bank.cards.fraud.list',
  kind: 'query',
  path: 'cards.fraud.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid() }),
  output: z.object({ reports: z.array(fraudReportOutput) }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_FRAUD_REPORT = defineProcedure({
  ...base,
  name: 'bank.cards.fraud.report',
  kind: 'mutation',
  path: 'cards.fraud.report',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), authorizationId: z.string().guid() }),
  output: fraudReportOutput,
  samples: [
    {
      verdict: 'accept',
      input: { cardId: '11111111-1111-4111-8111-111111111111', authorizationId: '11111111-1111-4111-8111-111111111111' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_SECRETS_OFFERED = defineProcedure({
  ...base,
  name: 'bank.cards.secretsOffered',
  kind: 'query',
  path: 'cards.secretsOffered',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ details: z.boolean(), pin: z.boolean(), wallet: z.boolean(), test: z.boolean(), walletNotOffered: z.boolean() }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_CARDS_REVEAL = defineProcedure({
  ...base,
  name: 'bank.cards.reveal',
  kind: 'mutation',
  path: 'cards.reveal',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), revealId: z.string().guid(), stepUpApprovalId: stepUpApprovalField }),
  output: z.object({ pan: z.string(), expiry: z.string(), cvv: z.string(), expiresAt: z.string(), test: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', revealId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_PIN_REVEAL = defineProcedure({
  ...base,
  name: 'bank.cards.pin.reveal',
  kind: 'mutation',
  path: 'cards.pin.reveal',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), revealId: z.string().guid(), stepUpApprovalId: stepUpApprovalField }),
  output: z.object({ pin: z.string(), expiresAt: z.string(), test: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', revealId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_PIN_SET = defineProcedure({
  ...base,
  name: 'bank.cards.pin.set',
  kind: 'mutation',
  path: 'cards.pin.set',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    commandId: z.string().guid(),
    pin: z.string().min(1).max(64),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    {
      verdict: 'accept',
      input: { cardId: '11111111-1111-4111-8111-111111111111', commandId: '11111111-1111-4111-8111-111111111111', pin: 'USDC' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_WALLET_TOKENS = defineProcedure({
  ...base,
  name: 'bank.cards.walletTokens',
  kind: 'query',
  path: 'cards.walletTokens',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid() }),
  output: z.object({
    test: z.boolean(),
    tokens: z.array(
      z.object({
        id: z.string(),
        wallet: z.enum(['apple', 'google']),
        state: z.enum(['added', 'paused', 'closed']),
        addedAt: z.string(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_WALLET_PROVISION = defineProcedure({
  ...base,
  name: 'bank.cards.walletProvision',
  kind: 'mutation',
  path: 'cards.walletProvision',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    provisionId: z.string().guid(),
    wallet: z.enum(['apple', 'google']),
    nonce: z.string().min(1).max(4096),
  }),
  output: z.object({ payload: z.string(), expiresAt: z.string(), test: z.boolean() }),
  samples: [
    {
      verdict: 'accept',
      input: {
        cardId: '11111111-1111-4111-8111-111111111111',
        provisionId: '11111111-1111-4111-8111-111111111111',
        wallet: 'apple',
        nonce: 'USDC',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_LIST = defineProcedure({
  ...base,
  name: 'bank.cards.list',
  kind: 'query',
  path: 'cards.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(cardOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_PARTNER_HELD = defineProcedure({
  ...base,
  name: 'bank.cards.partnerHeld',
  kind: 'query',
  path: 'cards.partnerHeld',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), limit: z.number().int().min(1).max(200).optional() }),
  output: z.object({
    heldBy: z.enum(['ledger', 'partner', 'none']),
    figures: partnerFiguresOutput.nullable(),
    authorizations: z.array(
      z.object({
        authorizationId: z.string(),
        authorizationRef: z.string(),
        amount: amountString,
        report: partnerHoldReportOutput.nullable(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_SET_STATUS = defineProcedure({
  ...base,
  name: 'bank.cards.setStatus',
  kind: 'mutation',
  path: 'cards.setStatus',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ cardId: z.string().guid(), status: z.enum(['active', 'frozen', 'closed']), stepUpApprovalId: stepUpApprovalField }),
  output: z.object({ id: z.string(), status: z.string() }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', status: 'active' } },
    { verdict: 'refuse', input: 42 },
  ],
});
