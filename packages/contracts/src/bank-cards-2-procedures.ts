import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString, cardOutput, shippingAddressInput } from './bank-call-schemas.js';
import { stepUpApprovalField } from './bank-cards-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_CARDS_ISSUE = defineProcedure({
  ...base,
  name: 'bank.cards.issue',
  kind: 'mutation',
  path: 'cards.issue',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    assetId: assetIdSchema.min(1).max(16),
    settlementAssetId: z.string().min(1).max(16).optional(),
    cashbackBps: z.number().int().min(0).max(10_000).optional(),
    perAuthorizationLimit: amountString,
    cardType: z.enum(['virtual', 'physical']).optional(),
    shippingAddress: shippingAddressInput.optional(),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: cardOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC', perAuthorizationLimit: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_SET_LIMITS = defineProcedure({
  ...base,
  name: 'bank.cards.setLimits',
  kind: 'mutation',
  path: 'cards.setLimits',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    commandId: z.string().guid(),
    perAuthorizationLimit: amountString,
    dailyLimit: amountString.nullable().optional(),
    monthlyLimit: amountString.nullable().optional(),
    cashLimit: amountString.nullable().optional(),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: cardOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        cardId: '11111111-1111-4111-8111-111111111111',
        commandId: '11111111-1111-4111-8111-111111111111',
        perAuthorizationLimit: '1',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_SET_CHANNELS = defineProcedure({
  ...base,
  name: 'bank.cards.setChannels',
  kind: 'mutation',
  path: 'cards.setChannels',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    cardId: z.string().guid(),
    commandId: z.string().guid(),
    online: z.boolean(),
    contactless: z.boolean(),
    atm: z.boolean(),
    abroad: z.boolean(),
  }),
  output: cardOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        cardId: '11111111-1111-4111-8111-111111111111',
        commandId: '11111111-1111-4111-8111-111111111111',
        online: true,
        contactless: true,
        atm: true,
        abroad: true,
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
