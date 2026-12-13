import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { academyPublicCourseCardSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_COURSES = defineProcedure({
  ...base,
  name: 'academy.publicCourses',
  kind: 'query',
  path: 'publicCourses',
  access: { caller: 'public' },
  refusals: { 'academy.slug_reserved': 'BAD_REQUEST' },
  input: NO_INPUT,
  output: z.array(academyPublicCourseCardSchema),
  samples: [{ verdict: 'accept' }],
});
