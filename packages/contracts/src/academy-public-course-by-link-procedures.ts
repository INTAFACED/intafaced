import { defineProcedure } from './procedure.js';
import { academyCourseByLinkInputSchema, academyCourseLearnerViewSchema } from './academy-courses.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_COURSE_BY_LINK = defineProcedure({
  ...base,
  name: 'academy.publicCourseByLink',
  kind: 'mutation',
  path: 'publicCourseByLink',
  access: { caller: 'public' },
  refusals: { 'academy.course_not_found': 'NOT_FOUND' },
  input: academyCourseByLinkInputSchema,
  output: academyCourseLearnerViewSchema,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder', key: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
