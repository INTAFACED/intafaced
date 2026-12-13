import { defineProcedure } from './procedure.js';
import { academyBuyCourseInputSchema, academyCoursePurchaseViewSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_BUY_COURSE = defineProcedure({
  ...base,
  name: 'academy.buyCourse',
  kind: 'mutation',
  path: 'buyCourse',
  access: { caller: 'scope', scope: 'academy:write', module: 'academy' },
  refusals: {
    'academy.course_not_found': 'NOT_FOUND',
    'academy.payments_off': 'PRECONDITION_FAILED',
    'academy.price_unset': 'PRECONDITION_FAILED',
    'academy.purchase_not_found': 'NOT_FOUND',
    'academy.wallet_invalid': 'BAD_REQUEST',
    'academy.wallet_not_linked': 'FORBIDDEN',
    'academy.wallet_unread': 'PRECONDITION_FAILED',
  },
  input: academyBuyCourseInputSchema,
  output: academyCoursePurchaseViewSchema,
  samples: [
    { verdict: 'accept', input: { slug: 'USDC', wallet: '0x0000000000000000000000000000000000000000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
