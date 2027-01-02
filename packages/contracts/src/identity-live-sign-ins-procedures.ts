import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

export const IDENTITY_LIVE_SIGN_INS = defineProcedure({
  name: 'identity.liveSignIns',
  service: 'svc-identity',
  transport: 'http',
  method: 'GET',
  path: '/internal/live-sign-ins/:userId',
  params: z.object({ userId: z.string().uuid() }),
  access: { caller: 'service', callers: ['svc-trade', 'svc-notify'] },
  refusals: {
    'identity.unauthenticated': 'UNAUTHORIZED',
    'identity.forbidden': 'FORBIDDEN',
    'identity.account_not_found': 'NOT_FOUND',
    'identity.live_sign_ins_unavailable': 'SERVICE_UNAVAILABLE',
  },
  input: NO_INPUT,
  output: z.object({
    userId: z.string().uuid(),
    signIns: z.array(z.string().guid()),
    /** When somebody last used the app in each of them. A page left open alone is no use. Absent: that version of the service doesn't say. */
    usedAt: z.record(z.string().guid(), z.string().datetime({ offset: true })).optional(),
  }),
  samples: [{ verdict: 'accept' }],
});
