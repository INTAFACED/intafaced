import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { publicAmbassadorPayQuoteOut, residencyStatus } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_RESIDENCY_PAY_QUOTE = defineProcedure({
  ...base,
  name: 'academy.residencyPayQuote',
  kind: 'query',
  path: 'residencyPayQuote',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {},
  input: z.object({ residencyStatus: residencyStatus.optional() }).optional(),
  output: publicAmbassadorPayQuoteOut,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
