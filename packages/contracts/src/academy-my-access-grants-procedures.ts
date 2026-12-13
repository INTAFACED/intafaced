import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyAccessGrantSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_MY_ACCESS_GRANTS = defineProcedure({
  ...base,
  name: 'academy.myAccessGrants',
  kind: 'query',
  path: 'myAccessGrants',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.slug_reserved': 'BAD_REQUEST' },
  output: z.array(academyAccessGrantSchema),
});
