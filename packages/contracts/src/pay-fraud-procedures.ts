import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { fraudReviewRowSchema } from './pay-call-schemas.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_FRAUD_LIST_OPEN_REVIEWS = defineProcedure({
  ...base,
  name: 'pay.fraud.listOpenReviews',
  kind: 'query',
  path: 'fraud.listOpenReviews',
  access: { caller: 'scope', scope: 'admin:treasury', module: 'pay' },
  refusals: {},
  input: z
    .object({
      merchantId: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(fraudReviewRowSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
