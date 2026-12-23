import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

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

export const customerCardOutput = cardOutput.omit({ shippingAddress: true });

export const BANK_OPS_CUSTOMER_CARDS = defineProcedure({
  ...base,
  name: 'bank.ops.customerCards',
  kind: 'query',
  path: 'ops.customerCards',
  access: { caller: 'scope', scope: 'admin:read' },
  input: z
    .object({
      userId: z.string().guid(),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .strict(),
  output: z.object({ userId: z.string(), cards: z.array(customerCardOutput) }),
  samples: [
    { verdict: 'accept', input: { userId: '00000000-0000-4000-8000-000000000001', limit: 50 } },
    { verdict: 'refuse', input: 42 },
  ],
});
