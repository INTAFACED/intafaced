import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountSchema, assetIdSchema, checkoutSessionView } from './pay-call-schemas.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_CHECKOUT_STATUS = defineProcedure({
  ...base,
  name: 'pay.checkout.status',
  kind: 'query',
  path: 'checkout.status',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ sessionToken: z.string().min(8).max(200) }),
  output: checkoutSessionView,
  samples: [
    { verdict: 'accept', input: { sessionToken: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_CHECKOUT_OPEN = defineProcedure({
  ...base,
  name: 'pay.checkout.open',
  kind: 'mutation',
  path: 'checkout.open',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    token: z.string().min(8).max(200),
    amount: amountSchema.optional(),
    assetId: assetIdSchema.optional(),
    geoCountry: z.string().max(8).optional(),
    method: z.string().max(32).optional(),
    payerName: z.string().max(1000).optional(),
  }),
  output: z.object({ sessionToken: z.string(), session: checkoutSessionView }),
  samples: [
    { verdict: 'accept', input: { token: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
