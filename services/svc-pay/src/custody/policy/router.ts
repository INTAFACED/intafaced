import { router } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import type { founderProcedure } from '../../namespaces/founder-procedure.js';
import { custodyPolicyToTrpcError } from './errors.js';
import {
  policyDecisionViewSchema,
  policyDraftInputSchema,
  policyListInputSchema,
  policySimulateInputSchema,
  policyValidateInputSchema,
  policyValidationViewSchema,
  policyVersionViewSchema,
} from './schemas.js';
import type { CustodyPolicyService } from './service.js';
import { makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(custodyPolicyToTrpcError);

const inlineSchema1 = z.array(policyVersionViewSchema);
const inlineSchema2 = z.object({}).strict().optional();

export function createCustodyPolicyRouters(
  founder: ReturnType<typeof founderProcedure>,
  service: CustodyPolicyService,
  actorOf: (ctx: unknown) => string,
) {
  return {
    policy: router({
      list: founder
        .input(policyListInputSchema)
        .output(inlineSchema1)
        .query(({ input }) => wrap(() => service.list(input.limit))),
      current: founder
        .input(inlineSchema2)
        .output(policyVersionViewSchema)
        .query(() => wrap(() => service.current())),
      validate: founder
        .input(policyValidateInputSchema)
        .output(policyValidationViewSchema)
        .query(({ input }) => wrap(() => service.validate(input.rules))),
      draft: founder
        .input(policyDraftInputSchema)
        .output(policyVersionViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.saveDraft(actorOf(ctx), input))),
      simulate: founder
        .input(policySimulateInputSchema)
        .output(policyDecisionViewSchema)
        .query(({ input }) => wrap(() => service.simulate(input))),
    }),
  };
}
