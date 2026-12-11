import { defineProcedure } from './procedure.js';
import { academyAuthoredCourseEnrolmentSchema, academyEnrolCourseInputSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_ENROL_AUTHORED_COURSE = defineProcedure({
  ...base,
  name: 'academy.enrolAuthoredCourse',
  kind: 'mutation',
  path: 'enrolAuthoredCourse',
  access: { caller: 'scope', scope: 'academy:write', module: 'academy' },
  refusals: {
    'academy.course_not_found': 'NOT_FOUND',
    'academy.enrolment_closed': 'PRECONDITION_FAILED',
    'academy.payment_required': 'FORBIDDEN',
  },
  input: academyEnrolCourseInputSchema,
  output: academyAuthoredCourseEnrolmentSchema,
  outputChecks: { enrolment_terms_holds: { at: 'output', says: 'seatsRemaining is set exactly when a seat cap is' } },
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder', track: 'audit' } },
    { verdict: 'refuse', input: 42 },
  ],
});
