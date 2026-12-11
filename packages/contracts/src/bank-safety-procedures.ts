import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_SAFETY_REGION_NOTICE = defineProcedure({
  ...base,
  name: 'bank.safety.regionNotice',
  kind: 'query',
  path: 'safety.regionNotice',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z
    .object({
      region: z.string(),
      blocked: z.boolean(),
      code: z.string().nullable(),
      restriction: z.string().nullable(),
      blockedBy: z.string().nullable(),
      wording: z.string().nullable(),
    })
    .strict(),
  samples: [{ verdict: 'accept' }],
});
