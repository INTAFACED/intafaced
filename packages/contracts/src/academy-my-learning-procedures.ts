import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyMyCourseSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_MY_LEARNING = defineProcedure({
  ...base,
  name: 'academy.myLearning',
  kind: 'query',
  path: 'myLearning',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.curriculum_not_found': 'NOT_FOUND', 'academy.slug_reserved': 'BAD_REQUEST' },
  output: z.array(academyMyCourseSchema),
  outputChecks: { academy_my_course_holds: { at: 'output[]', says: 'more items completed than the course has' } },
});
