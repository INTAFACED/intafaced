import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { venueIncidentOutput } from './notify-call-schemas.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc', refusals: {} } as const;

export const NOTIFY_HEALTH = defineProcedure({
  ...base,
  name: 'notify.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  output: z.object({
    ok: z.boolean(),
    service: z.literal('svc-notify'),
    fanoutEnabled: z.boolean(),
    venueIncident: venueIncidentOutput,
  }),
});
