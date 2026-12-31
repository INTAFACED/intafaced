import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const stepUpApprovalField = z.string().min(1).max(128).optional();

export const cardFinish = z.object({
  image: z
    .string()
    .max(1400000)
    .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/)
    .nullable(),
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
  purpose: z.string().nullable().optional(),
  onlyMerchant: z.string().nullable().optional(),
  onlyCategory: z.string().nullable().optional(),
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
    open: z.string(),
    expiresAt: z.string().nullable(),
    assetId: assetIdSchema.optional(),
  })
  .strict();

export const BANK_CARDS_PROGRAMME = defineProcedure({
  ...base,
  name: 'bank.cards.programme',
  kind: 'query',
  path: 'cards.programme',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  output: z.object({ id: z.string(), simulated: z.boolean(), displayName: z.string() }),
});

export const BANK_CARDS_CASHBACK = defineProcedure({
  ...base,
  name: 'bank.cards.cashback',
  kind: 'query',
  path: 'cards.cashback',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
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
});

export const BANK_CARDS_PAY_FROM = defineProcedure({
  ...base,
  name: 'bank.cards.payFrom',
  kind: 'query',
  path: 'cards.payFrom',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  output: payFromOutput,
});

export const BANK_CARDS_SET_PAY_FROM_ORDER = defineProcedure({
  ...base,
  name: 'bank.cards.setPayFromOrder',
  kind: 'mutation',
  path: 'cards.setPayFromOrder',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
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

export const BANK_CARDS_LIST = defineProcedure({
  ...base,
  name: 'bank.cards.list',
  kind: 'query',
  path: 'cards.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(
    cardOutput.extend({
      approved: z.array(z.object({ id: z.string(), to: z.string(), amount: amountString, since: z.string() })).optional(),
    }),
  ),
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
  input: z.object({ cardId: z.string().guid(), limit: z.number().int().min(1).max(200).optional() }),
  output: z.object({
    heldBy: z.enum(['ledger', 'partner', 'none']),
    figures: partnerFiguresOutput.nullable(),
    capacity: z
      .object({
        available: z.string(),
        spending: z.string(),
        held: z.string(),
        limit: z.string(),
        reason: z.string(),
        waiting: z.string().optional(),
        code: z.string().optional(),
      })
      .nullable()
      .optional(),
    notices: z
      .array(
        z.object({
          id: z.string(),
          purchase: z.string(),
          kind: z.string(),
          at: z.string(),
          merchant: z.string().nullable(),
          reason: z.string().nullable(),
          minor: z.string(),
          held: z.string(),
          charged: z.string(),
          returned: z.string(),
          review: z.string(),
          disputed: z.string(),
          deadline: z.string(),
          received: z.boolean(),
          approved: z.boolean().nullable(),
        }),
      )
      .optional(),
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
  input: z.object({ cardId: z.string().guid(), status: z.enum(['active', 'frozen', 'closed']), stepUpApprovalId: stepUpApprovalField }),
  output: z.object({ id: z.string(), status: z.string() }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', status: 'active' } },
    { verdict: 'refuse', input: 42 },
  ],
});
