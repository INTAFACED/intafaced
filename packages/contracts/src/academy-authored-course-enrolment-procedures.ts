import { defineProcedure } from './procedure.js';
import { academyAuthoredCourseInputSchema } from './academy-courses.js';
import { academyAuthoredCourseEnrolmentSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_AUTHORED_COURSE_ENROLMENT = defineProcedure({
  ...base,
  name: 'academy.authoredCourseEnrolment',
  kind: 'query',
  path: 'authoredCourseEnrolment',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {
    'academy.course_not_found': 'NOT_FOUND',
    'academy.enrolment_closed': 'PRECONDITION_FAILED',
    'academy.payment_required': 'FORBIDDEN',
  },
  input: academyAuthoredCourseInputSchema,
  output: academyAuthoredCourseEnrolmentSchema,
  outputChecks: { enrolment_terms_holds: { at: 'output', says: 'seatsRemaining is set exactly when a seat cap is' } },
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
