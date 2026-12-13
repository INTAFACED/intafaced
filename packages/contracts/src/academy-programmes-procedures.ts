import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyProgrammeSchema, academyProgrammesInputSchema } from './academy-programmes.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PROGRAMMES = defineProcedure({
  ...base,
  name: 'academy.programmes',
  kind: 'query',
  path: 'programmes',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.cert_invalid': 'BAD_REQUEST', 'academy.slug_reserved': 'BAD_REQUEST' },
  input: academyProgrammesInputSchema,
  output: z.array(academyProgrammeSchema),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
