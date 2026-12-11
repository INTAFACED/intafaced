import { defineProcedure } from './procedure.js';
import { academyAuthoredCourseInputSchema, academyCourseLearnerViewSchema } from './academy-courses.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_AUTHORED_COURSE = defineProcedure({
  ...base,
  name: 'academy.publicAuthoredCourse',
  kind: 'query',
  path: 'publicAuthoredCourse',
  access: { caller: 'public' },
  refusals: {
    'academy.course_not_found': 'NOT_FOUND',
    'academy.enrolment_closed': 'PRECONDITION_FAILED',
    'academy.payment_required': 'FORBIDDEN',
  },
  input: academyAuthoredCourseInputSchema,
  output: academyCourseLearnerViewSchema,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
