import { defineProcedure } from './procedure.js';
import { academyAuthoredCourseInputSchema, academyCourseLearnerViewSchema } from './academy-courses.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_AUTHORED_COURSE = defineProcedure({
  ...base,
  name: 'academy.authoredCourse',
  kind: 'query',
  path: 'authoredCourse',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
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
