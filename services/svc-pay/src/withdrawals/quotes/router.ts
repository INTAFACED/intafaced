import { router } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { FounderAuthority } from '../../founder-authority.js';
import { founderProcedure } from '../../namespaces/founder-procedure.js';
import { withdrawalQuoteToTrpcError } from './errors.js';
import { adminQuoteViewSchema, listInputSchema, policyViewSchema, setPolicyInputSchema } from './schemas.js';
import { WithdrawalQuoteService } from './service.js';
import { founderActorOf as actorOf, makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

export type WithdrawalQuoteMountDeps = Omit<WithdrawalQuoteRouterDeps, 'founderAuthority'>;

export interface WithdrawalQuoteRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly now?: () => Date;
}

const wrap = makeTrpcWrap(withdrawalQuoteToTrpcError);

export function createWithdrawalQuoteRouter(deps: WithdrawalQuoteRouterDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const service = new WithdrawalQuoteService({ sql: deps.sql, now: deps.now });
  return router({
    policy: founder
      .input(z.object({}).strict())
      .output(policyViewSchema)
      .query(() => wrap(() => service.policy())),
    setPolicy: founder
      .input(setPolicyInputSchema)
      .output(policyViewSchema)
      .mutation(({ ctx, input }) => wrap(() => service.setPolicy(actorOf(ctx), input))),
    list: founder
      .input(listInputSchema)
      .output(z.array(adminQuoteViewSchema))
      .query(({ input }) => wrap(() => service.list(input))),
  });
}
