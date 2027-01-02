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
    /**
     * When the person last took their account back: a new password, a freeze after a break-in, or a recovery through support. Once the
     * account is closed: now. What was set up before to
     * tell of the account elsewhere, a chat or an address, ends with it. Null: never. Absent: that version of the service doesn't say.
     */
    takenBackAt: z.string().datetime({ offset: true }).nullable().optional(),
    /** Whether we hold the account frozen. Its trades go on at the exchange, so a chat or an address still hears that one is in danger, and nothing else. */
    frozen: z.boolean().optional(),
  }),
  samples: [{ verdict: 'accept' }],
});
