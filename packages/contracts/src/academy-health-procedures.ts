import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc', refusals: {} } as const;

export const ACADEMY_HEALTH = defineProcedure({
  ...base,
  name: 'academy.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  output: z.object({ ok: z.boolean(), service: z.literal('svc-academy') }),
});
