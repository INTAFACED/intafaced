import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString, cardOutput } from './bank-call-schemas.js';
import { stepUpApprovalField } from './bank-cards-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_CARDS_ISSUE = defineProcedure({
  ...base,
  name: 'bank.cards.issue',
  kind: 'mutation',
  path: 'cards.issue',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({
    cardId: z.string().guid(),
    assetId: assetIdSchema.min(1).max(16),
    perAuthorizationLimit: amountString,
    cardType: z.enum(['virtual']).optional(),
    purpose: z.string().min(1).max(48).optional(),
    onlyMerchant: z.string().min(1).max(96).optional(),
    onlyCategory: z
      .string()
      .regex(/^[0-9]{4}$/)
      .optional(),
    designId: z.enum(['dragon', 'tiger', 'wolf']).optional(),
    replacesCardId: z.string().guid().optional(),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: cardOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC', perAuthorizationLimit: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

const billId = z.string().guid();
const billDetails = z.object({
  id: billId,
  shop: z.string().min(1).max(64),
  category: z.string().regex(/^[0-9]{4}$/),
  minor: z.string().regex(/^[1-9][0-9]{0,11}$/),
});
const billOutput = billDetails.extend({
  heldMinor: z
    .string()
    .regex(/^[0-9]+$/)
    .optional(),
  state: z.enum(['open', 'checking', 'paid', 'refunded', 'partially_refunded', 'partially_paid', 'review', 'declined', 'expired']),
  mine: z.boolean(),
  seller: z.boolean(),
  cardId: billId.nullable(),
});
const exampleBill = { id: '11111111-1111-4111-8111-111111111111', shop: 'Cafe', category: '5812', minor: '700' };

export const BANK_CARDS_OPEN_BILL = defineProcedure({
  ...base,
  name: 'bank.cards.openBill',
  kind: 'mutation',
  path: 'cards.openBill',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: billDetails,
  output: billOutput,
  samples: [
    { verdict: 'accept', input: exampleBill },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_BILL = defineProcedure({
  ...base,
  name: 'bank.cards.bill',
  kind: 'query',
  path: 'cards.bill',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({ id: billId }),
  output: billOutput,
  samples: [
    { verdict: 'accept', input: { id: exampleBill.id } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_PAY_BILL = defineProcedure({
  ...base,
  name: 'bank.cards.payBill',
  kind: 'mutation',
  path: 'cards.payBill',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: billDetails.extend({ cardId: billId, medium: z.enum(['metal', 'pass', 'passReturn']).optional() }),
  output: billOutput,
  samples: [
    { verdict: 'accept', input: { ...exampleBill, cardId: '22222222-2222-4222-8222-222222222222' } },
    { verdict: 'refuse', input: 42 },
  ],
});

const controls = z.object({
  perAuthorizationLimit: amountString,
  purpose: z.string().min(1).max(48).optional(),
  onlyMerchant: z.string().min(1).max(96).optional(),
  onlyCategory: z
    .string()
    .regex(/^[0-9]{4}$/)
    .optional(),
});
export const BANK_CARDS_CHANGE_LIMITS = defineProcedure({
  ...base,
  name: 'bank.cards.changeLimits',
  kind: 'mutation',
  path: 'cards.changeLimits',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: controls.extend({ cardId: z.string().guid(), purpose: z.string().min(1).max(48), previous: controls }),
  output: cardOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        cardId: '11111111-1111-4111-8111-111111111111',
        perAuthorizationLimit: '25',
        purpose: 'Lunch',
        previous: { perAuthorizationLimit: '100' },
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
export const BANK_CARDS_TILL_READY = defineProcedure({
  ...base,
  name: 'bank.cards.tillReady',
  kind: 'query',
  path: 'cards.tillReady',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  output: z.object({ ready: z.boolean(), checkout: z.boolean().optional() }),
});

export const BANK_CARDS_SAMPLE = defineProcedure({
  ...base,
  name: 'bank.cards.sample',
  kind: 'mutation',
  path: 'cards.sample',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({
    cardId: z.string().guid(),
    action: z.enum(['read', 'order', 'send', 'receive', 'activate', 'metalRead', 'metalOrder', 'metalActivate']),
    proof: z.string().min(12).max(12).optional(),
  }),
  output: z.object({
    simulated: z.literal(true),
    state: z.enum(['none', 'ordered', 'sent', 'delivered', 'activated', 'making', 'active', 'locked']),
    left: z.number().int().min(0).max(3).optional(),
  }),
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', action: 'order' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_CARDS_SALE = defineProcedure({
  ...base,
  name: 'bank.cards.sale',
  kind: 'mutation',
  path: 'cards.sale',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({
    id: billId,
    code: z.string().min(12).max(40),
    minor: z.string().regex(/^[1-9][0-9]{0,11}$/),
    action: z.enum(['pay', 'read', 'back']),
  }),
  output: z.object({ state: z.enum(['paid', 'checking', 'declined', 'refunded']) }),
  samples: [
    { verdict: 'accept', input: { id: exampleBill.id, code: 'the_counter_1', minor: '450', action: 'pay' } },
    { verdict: 'refuse', input: 42 },
  ],
});
