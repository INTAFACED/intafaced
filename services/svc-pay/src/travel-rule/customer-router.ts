import { router, scopedProcedure } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import { travelRuleToTrpcError } from './errors.js';
import { customerStatusSchema } from './schemas.js';
import type { TravelRuleService } from './service.js';

async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw travelRuleToTrpcError(error);
  }
}

export function createTravelRuleCustomerRouter(service: TravelRuleService) {
  return router({
    travelRule: router({
      status: router({
        get: scopedProcedure('trade:read', { module: 'ledger' })
          .input(z.object({ withdrawalId: z.string().guid() }).strict())
          .output(customerStatusSchema)
          .query(({ ctx, input }) => wrap(() => service.statusForCustomer(ctx.principal.userId, input.withdrawalId))),
      }),
    }),
  });
}
