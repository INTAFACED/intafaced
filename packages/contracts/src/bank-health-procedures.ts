import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_HEALTH = defineProcedure({
  ...base,
  name: 'bank.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ ok: z.boolean(), service: z.literal('svc-bank') }),
  samples: [{ verdict: 'accept' }],
});
