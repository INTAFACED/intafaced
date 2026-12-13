import { defineProcedure, NO_INPUT } from './procedure.js';
import { academyPublicHubSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_HUB = defineProcedure({
  ...base,
  name: 'academy.publicHub',
  kind: 'query',
  path: 'publicHub',
  access: { caller: 'public' },
  refusals: {
    'academy.curriculum_not_found': 'NOT_FOUND',
    'academy.prerequisite_unmet': 'PRECONDITION_FAILED',
    'academy.sign_in_required': 'FORBIDDEN',
    'academy.slug_reserved': 'BAD_REQUEST',
    'academy.window_invalid': 'BAD_REQUEST',
  },
  input: NO_INPUT,
  output: academyPublicHubSchema,
  samples: [{ verdict: 'accept' }],
});
