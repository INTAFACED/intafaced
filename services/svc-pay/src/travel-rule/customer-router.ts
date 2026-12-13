import { router, scopedProcedure } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import { travelRuleToTrpcError } from './errors.js';
import { customerStatusSchema } from './schemas.js';
import type { TravelRuleService } from './service.js';
import { makeTrpcWrap } from '../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(travelRuleToTrpcError);

const inlineSchema1 = z.object({ withdrawalId: z.string().guid() }).strict();

export function createTravelRuleCustomerRouter(service: TravelRuleService) {
  return router({
    travelRule: router({
      status: router({
        get: scopedProcedure('trade:read', { module: 'ledger' })
          .input(inlineSchema1)
          .output(customerStatusSchema)
          .query(({ ctx, input }) => wrap(() => service.statusForCustomer(ctx.principal.userId, input.withdrawalId))),
      }),
    }),
  });
}
