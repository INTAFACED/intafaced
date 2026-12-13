import { router } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import type { founderProcedure } from '../../namespaces/founder-procedure.js';
import { custodySweepToTrpcError } from './errors.js';
import {
  sweepCreateInputSchema,
  sweepDueViewSchema,
  sweepExecuteInputSchema,
  sweepListInputSchema,
  sweepPairInputSchema,
  sweepPolicyPayloadViewSchema,
  sweepPolicySetInputSchema,
  sweepPolicyViewSchema,
  sweepViewSchema,
} from './schemas.js';
import type { CustodySweepService } from './service.js';
import { makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(custodySweepToTrpcError);

export function createCustodySweepRouters(
  founder: ReturnType<typeof founderProcedure>,
  service: CustodySweepService,
  actorOf: (ctx: unknown) => string,
) {
  return {
    sweeps: router({
      policy: router({
        get: founder
          .input(sweepPairInputSchema)
          .output(sweepPolicyViewSchema)
          .query(({ input }) => wrap(() => service.getPolicy(input.networkId, input.assetId))),
        validate: founder
          .input(sweepPolicySetInputSchema)
          .output(sweepPolicyPayloadViewSchema)
          .query(({ input }) => wrap(async () => service.validatePolicy(input))),
      }),
      due: founder
        .input(sweepPairInputSchema)
        .output(sweepDueViewSchema)
        .query(({ input }) => wrap(() => service.due(input.networkId, input.assetId))),
      list: founder
        .input(sweepListInputSchema)
        .output(z.array(sweepViewSchema))
        .query(({ input }) => wrap(() => service.list(input))),
      create: founder
        .input(sweepCreateInputSchema)
        .output(sweepViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.create(actorOf(ctx), input.depositId))),
      execute: founder
        .input(sweepExecuteInputSchema)
        .output(sweepViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.execute(actorOf(ctx), input.sweepId))),
    }),
  };
}
