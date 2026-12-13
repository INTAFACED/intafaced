import { defineProcedure } from './procedure.js';
import { curriculumDepthOut } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_CURRICULUM_DEPTH = defineProcedure({
  ...base,
  name: 'academy.curriculumDepth',
  kind: 'query',
  path: 'curriculumDepth',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.slug_reserved': 'BAD_REQUEST' },
  output: curriculumDepthOut,
});
