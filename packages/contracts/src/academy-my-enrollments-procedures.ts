import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc', refusals: {} } as const;

export const enrollmentOut = z.object({
  userId: z.string().guid(),
  pathSlug: z.string(),
  enrolledAt: z.iso.datetime({ offset: true }),
});

export const ACADEMY_MY_ENROLLMENTS = defineProcedure({
  ...base,
  name: 'academy.myEnrollments',
  kind: 'query',
  path: 'myEnrollments',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  output: z.array(enrollmentOut),
});
