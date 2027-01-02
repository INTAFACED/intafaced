import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const instant = z.string().datetime({ offset: true });
/**
 * Whether a device, an address or a chat that somebody had confirmed for their notices went in that time: removed, replaced, pushed out by a newer one or
 * signed out. Whoever waits so that the owner of an account hears of something first asks this.
 */
export const NOTIFY_WAY_GONE = defineProcedure({
  name: 'notify.wayGone',
  service: 'svc-notify',
  transport: 'http',
  method: 'POST',
  path: '/internal/way-gone',
  access: { caller: 'service', callers: ['svc-money'] },
  refusals: {
    'notify.unauthenticated': 'UNAUTHORIZED',
    'notify.forbidden': 'FORBIDDEN',
    'notify.input_invalid': 'BAD_REQUEST',
    'notify.ways_unavailable': 'SERVICE_UNAVAILABLE',
  },
  /** No longer ago than three days: nothing older is kept. */
  input: z.object({ userId: z.string().uuid(), from: instant, to: instant }).strict(),
  output: z.object({ userId: z.string().uuid(), gone: z.boolean() }),
  samples: [
    {
      verdict: 'accept',
      input: { userId: '11111111-1111-4111-8111-111111111111', from: '2027-01-02T00:00:00.000Z', to: '2027-01-03T00:00:00.000Z' },
    },
    { verdict: 'refuse', input: { userId: 'sam', from: '2027-01-02T00:00:00.000Z', to: '2027-01-03T00:00:00.000Z' } },
  ],
});
