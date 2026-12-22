import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const stepUpApprovalField = z.string().min(1).max(128).optional();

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
  input: z.object({ cardId: z.string().guid(), status: z.enum(['active', 'frozen', 'closed']), stepUpApprovalId: stepUpApprovalField }),
  output: z.object({ id: z.string(), status: z.string() }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', status: 'active' } },
    { verdict: 'refuse', input: 42 },
  ],
});
