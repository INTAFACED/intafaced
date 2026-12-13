import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', refusals: {} } as const;

export const QUANT_HEALTH = defineProcedure({
  ...base,
  name: 'quant.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  output: z.object({ ok: z.literal(true), service: z.literal('svc-quant') }),
});
