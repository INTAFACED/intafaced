import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

export const TRADE_VENUE_DEMO = defineProcedure({
  name: 'trade.venue.demo',
  service: 'svc-trade',
  transport: 'http',
  method: 'GET',
  path: '/api/v1/venue/demo',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {
    'trade.user_venue_off': 'NOT_FOUND',
    'trade.demo_unavailable': 'SERVICE_UNAVAILABLE',
  },
  input: NO_INPUT,
  output: z
    .object({
      environment: z.literal('demo'),
      venueId: z.string().min(1),
      displayName: z.string().min(1),
      proofLevel: z
        .string()
        .min(1)
        .refine((level) => level !== 'live', 'a demo venue is never live'),
      label: z.literal('TEST'),
      ledger: z.literal('none'),
    })
    .strict(),
  outputChecks: { notLive: { at: 'output.proofLevel', says: 'a demo venue is never live' } },
  samples: [{ verdict: 'accept' }],
});
