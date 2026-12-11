import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const text = z.string().min(1);

export const ACADEMY_INTERNAL_CURRICULUM = defineProcedure({
  name: 'academy.internal.curriculum',
  service: 'svc-academy',
  transport: 'http',
  method: 'GET',
  path: '/internal/curriculum',
  access: { caller: 'service', callers: ['svc-agents'] },
  refusals: { 'academy.unauthenticated': 'UNAUTHORIZED' },
  input: NO_INPUT,
  output: z.object({
    items: z.array(z.object({ slug: text, title: text })),
    licensedLibraryImported: z.literal(false),
    source: z.literal('platform-spine'),
  }),
  samples: [{ verdict: 'accept' }],
});
