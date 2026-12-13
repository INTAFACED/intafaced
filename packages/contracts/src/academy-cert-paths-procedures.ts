import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { curriculumPath } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_CERT_PATHS = defineProcedure({
  ...base,
  name: 'academy.certPaths',
  kind: 'query',
  path: 'certPaths',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(
    z.object({
      path: curriculumPath,
      certId: z.string().nullable(),
      refusal: z.literal('academy.certificate_unpublished').nullable(),
    }),
  ),
  samples: [{ verdict: 'accept' }],
});
