import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyPublicCatalogueInputSchema } from './academy-catalogue.js';
import { curriculumSummaryOut } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_CURRICULUM = defineProcedure({
  ...base,
  name: 'academy.publicCurriculum',
  kind: 'query',
  path: 'publicCurriculum',
  access: { caller: 'public' },
  refusals: { 'academy.slug_reserved': 'BAD_REQUEST' },
  input: academyPublicCatalogueInputSchema,
  output: z.array(curriculumSummaryOut),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
