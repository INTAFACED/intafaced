import { z } from 'zod';
import { defineProcedure } from './procedure.js';

export const IDENTITY_LIVE_SIGN_INS = defineProcedure({
  name: 'identity.liveSignIns',
  service: 'svc-identity',
  transport: 'http',
  method: 'GET',
  path: '/internal/live-sign-ins/:userId',
  params: z.object({ userId: z.string().uuid() }),
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: {
    'identity.unauthenticated': 'UNAUTHORIZED',
    'identity.forbidden': 'FORBIDDEN',
    'identity.account_not_found': 'NOT_FOUND',
    'identity.live_sign_ins_unavailable': 'SERVICE_UNAVAILABLE',
  },
  output: z.object({ userId: z.string().uuid(), signIns: z.array(z.string().guid()) }),
});
