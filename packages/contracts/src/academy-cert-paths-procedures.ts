import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { curriculumPath } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc', refusals: {} } as const;

export const ACADEMY_CERT_PATHS = defineProcedure({
  ...base,
  name: 'academy.certPaths',
  kind: 'query',
  path: 'certPaths',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  output: z.array(
    z.object({
      path: curriculumPath,
      certId: z.string().nullable(),
      refusal: z.literal('academy.certificate_unpublished').nullable(),
    }),
  ),
});
