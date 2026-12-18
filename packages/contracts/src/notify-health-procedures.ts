import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { venueIncidentOutput } from './notify-call-schemas.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;

export const NOTIFY_HEALTH = defineProcedure({
  ...base,
  name: 'notify.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    ok: z.boolean(),
    service: z.literal('svc-notify'),
    fanoutEnabled: z.boolean(),
    venueIncident: venueIncidentOutput,
  }),
  samples: [{ verdict: 'accept' }],
});
