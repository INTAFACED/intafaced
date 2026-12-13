import { defineProcedure, NO_INPUT } from './procedure.js';
import { certXpPlaneOut } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_CERT_XP_PLANE = defineProcedure({
  ...base,
  name: 'academy.certXpPlane',
  kind: 'query',
  path: 'certXpPlane',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {},
  input: NO_INPUT,
  output: certXpPlaneOut,
  samples: [{ verdict: 'accept' }],
});
