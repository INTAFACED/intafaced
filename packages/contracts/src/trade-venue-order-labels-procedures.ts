import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;

const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

export const venueOrderLabelsSchema = z.object({
  labels: z.array(z.object({ venueClientOrderId: z.string(), label: z.string() })),
  types: z.array(z.object({ venueClientOrderId: z.string(), type: z.enum(['limit', 'market']) })).optional(),
});

const OWNER = '0x1111111111111111111111111111111111111111';

export const VENUE_ORDER_LABELS_LIST = defineProcedure({
  ...base,
  name: 'trade.venueOrderLabels.list',
  kind: 'query',
  path: 'venueOrderLabels.list',
  access: READ,
  refusals: refuse({ 'trade.user_venue_off': 'SERVICE_UNAVAILABLE', 'trade.venue_request_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner: z.string().max(64) }),
  output: venueOrderLabelsSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: { owner: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});
