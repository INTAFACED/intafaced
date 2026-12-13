import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const text = z.string().min(1);

export const sbeConsumerSchema = z.object({
  id: text,
  marketId: text,
  connectedAt: text,
  framesSent: z.number().int().min(0),
  lastSequence: text.nullable(),
});

export const WS_SBE_CONSUMERS = defineProcedure({
  name: 'ws.sbe.consumers',
  service: 'svc-ws',
  transport: 'http',
  method: 'GET',
  path: '/internal/sbe/consumers',
  access: { caller: 'service', callers: ['svc-edge'] },
  refusals: {
    ws_status_unconfigured: 'SERVICE_UNAVAILABLE',
    unauthenticated: 'UNAUTHORIZED',
    forbidden: 'FORBIDDEN',
  },
  input: NO_INPUT,
  output: z.object({
    service: z.literal('svc-ws'),
    codecLinked: z.boolean(),
    consumers: z.array(sbeConsumerSchema),
    asOf: text,
  }),
  samples: [{ verdict: 'accept' }],
});
