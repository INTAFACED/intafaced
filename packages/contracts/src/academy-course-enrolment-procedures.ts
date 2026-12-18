import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyCourseEnrolmentSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_COURSE_ENROLMENT = defineProcedure({
  ...base,
  name: 'academy.courseEnrolment',
  kind: 'query',
  path: 'courseEnrolment',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.course_not_found': 'NOT_FOUND', 'academy.slug_reserved': 'BAD_REQUEST' },
  input: z.object({ slug: z.string().min(1).max(64) }).strict(),
  output: academyCourseEnrolmentSchema,
  outputChecks: { enrolment_terms_holds: { at: 'output', says: 'seatsRemaining is set exactly when a seat cap is' } },
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
