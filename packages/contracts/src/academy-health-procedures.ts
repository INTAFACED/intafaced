import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_HEALTH = defineProcedure({
  ...base,
  name: 'academy.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ ok: z.boolean(), service: z.literal('svc-academy') }),
  samples: [{ verdict: 'accept' }],
});
