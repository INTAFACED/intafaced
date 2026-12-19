import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_HEALTH = defineProcedure({
  ...base,
  name: 'bank.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  output: z.object({ ok: z.boolean(), service: z.literal('svc-bank') }),
});
