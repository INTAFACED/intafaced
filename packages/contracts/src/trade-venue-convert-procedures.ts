import { z } from 'zod';
import { defineProcedure } from './procedure.js';

export const venueConvertSettledSchema = z.object({
  state: z.enum(['accepted', 'waiting', 'refused', 'never_arrived']),
  detail: z.string().nullable(),
  coinKept: z.string().nullable(),
});

const ACTION_KEY = 'convert:0x1111111111111111111111111111111111111111:cq-test-0001';

export const VENUE_CONVERT_SETTLE_UNANSWERED = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.venueConvert.settleUnanswered',
  kind: 'mutation',
  path: 'venueConvert.settleUnanswered',
  access: { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' },
  refusals: {
    'trade.user_venue_off': 'SERVICE_UNAVAILABLE',
    'trade.venue_request_invalid': 'BAD_REQUEST',
    'trade.venue_action_unknown': 'NOT_FOUND',
  },
  input: z.object({ actionKey: z.string().max(200) }),
  output: venueConvertSettledSchema,
  samples: [
    { verdict: 'accept', input: { actionKey: ACTION_KEY } },
    { verdict: 'refuse', input: { actionKey: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});
