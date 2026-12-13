import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyItemVideoSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_ITEM_VIDEO = defineProcedure({
  ...base,
  name: 'academy.itemVideo',
  kind: 'query',
  path: 'itemVideo',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.curriculum_not_found': 'NOT_FOUND', 'academy.slug_reserved': 'BAD_REQUEST' },
  input: z.object({ itemSlug: z.string().min(1).max(120) }).strict(),
  output: academyItemVideoSchema,
  samples: [
    { verdict: 'accept', input: { itemSlug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
