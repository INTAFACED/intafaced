import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_ELIGIBILITY_GET = defineProcedure({
  ...base,
  name: 'bank.eligibility.get',
  kind: 'query',
  path: 'eligibility.get',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({
      region: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/)
        .optional(),
    })
    .strict()
    .optional(),
  output: z.object({
    rules: z.object({
      countries: z.array(z.string()),
      entityTypes: z.array(z.string()),
      productRestrictions: z.array(z.object({ product: z.string(), restriction: z.string() })),
    }),
    verdict: z
      .object({
        region: z.string(),
        status: z.enum(['open', 'restricted', 'blocked']),
        minTier: z.string(),
        notes: z.string().nullable(),
        source: z.literal('JURISDICTION_MATRIX'),
        listed: z.boolean(),
      })
      .nullable(),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
