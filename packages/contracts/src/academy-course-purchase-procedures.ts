import { defineProcedure } from './procedure.js';
import { academyAuthoredCourseInputSchema } from './academy-courses.js';
import { academyCoursePurchaseViewSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_COURSE_PURCHASE = defineProcedure({
  ...base,
  name: 'academy.coursePurchase',
  kind: 'query',
  path: 'coursePurchase',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {
    'academy.course_not_found': 'NOT_FOUND',
    'academy.payments_off': 'PRECONDITION_FAILED',
    'academy.price_unset': 'PRECONDITION_FAILED',
    'academy.purchase_not_found': 'NOT_FOUND',
  },
  input: academyAuthoredCourseInputSchema,
  output: academyCoursePurchaseViewSchema,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
