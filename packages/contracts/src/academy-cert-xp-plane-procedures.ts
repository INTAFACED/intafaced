import { defineProcedure } from './procedure.js';
import { certXpPlaneOut } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc', refusals: {} } as const;

export const ACADEMY_CERT_XP_PLANE = defineProcedure({
  ...base,
  name: 'academy.certXpPlane',
  kind: 'query',
  path: 'certXpPlane',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  output: certXpPlaneOut,
});
