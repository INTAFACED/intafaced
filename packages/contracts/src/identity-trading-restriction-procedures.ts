import { z } from 'zod';
import { defineProcedure } from './procedure.js';

export const IDENTITY_TRADING_RESTRICTION = defineProcedure({
  name: 'identity.tradingRestriction',
  service: 'svc-identity',
  transport: 'http',
  method: 'GET',
  path: '/internal/trading-restriction/:userId',
  params: z.object({ userId: z.string().uuid() }),
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: {
    'identity.unauthenticated': 'UNAUTHORIZED',
    'identity.forbidden': 'FORBIDDEN',
    'identity.account_not_found': 'NOT_FOUND',
    'identity.trading_restriction_unavailable': 'SERVICE_UNAVAILABLE',
  },
  output: z.object({
    userId: z.string().uuid(),
    restricted: z.boolean(),
    selfFrozen: z.boolean(),
    emailProof: z.enum(['accepted', 'missing']),
    rankFeeDiscountBps: z.number().int().min(0).optional(),
  }),
});
