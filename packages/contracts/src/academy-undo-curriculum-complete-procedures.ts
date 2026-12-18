import { defineProcedure } from './procedure.js';
import { academyUndoCompletionInputSchema, academyUndoCompletionSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_UNDO_CURRICULUM_COMPLETE = defineProcedure({
  ...base,
  name: 'academy.undoCurriculumComplete',
  kind: 'mutation',
  path: 'undoCurriculumComplete',
  access: { caller: 'scope', scope: 'academy:write', module: 'academy' },
  refusals: { 'academy.curriculum_not_found': 'NOT_FOUND', 'academy.request_reused': 'CONFLICT', 'academy.slug_reserved': 'BAD_REQUEST' },
  input: academyUndoCompletionInputSchema,
  output: academyUndoCompletionSchema,
  samples: [
    { verdict: 'accept', input: { itemSlug: 'placeholder', completedAt: '2026-01-01T00:00:00.000Z', clientRequestId: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
