import { defineProcedure } from './procedure.js';
import { academyProgrammeInputSchema, academyProgrammeSchema } from './academy-programmes.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PROGRAMME = defineProcedure({
  ...base,
  name: 'academy.programme',
  kind: 'query',
  path: 'programme',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.cert_invalid': 'BAD_REQUEST', 'academy.programme_not_found': 'NOT_FOUND', 'academy.slug_reserved': 'BAD_REQUEST' },
  input: academyProgrammeInputSchema,
  output: academyProgrammeSchema,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
