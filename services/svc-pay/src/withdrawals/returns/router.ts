import { router } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { FounderAuthority } from '../../founder-authority.js';
import { founderProcedure } from '../../namespaces/founder-procedure.js';
import { withdrawalReturnToTrpcError } from './errors.js';
import { getInputSchema, listInputSchema, recordInputSchema, recreditInputSchema, returnViewSchema } from './schemas.js';
import { WithdrawalReturnService, type WithdrawalReturnLedger } from './service.js';
import { founderActorOf as actorOf, makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

export type WithdrawalReturnMountDeps = Omit<WithdrawalReturnRouterDeps, 'founderAuthority'>;

export interface WithdrawalReturnRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly ledger: WithdrawalReturnLedger;
}

const wrap = makeTrpcWrap(withdrawalReturnToTrpcError);

export function createWithdrawalReturnRouter(deps: WithdrawalReturnRouterDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const service = new WithdrawalReturnService({ sql: deps.sql, ledger: deps.ledger });
  return router({
    record: founder
      .input(recordInputSchema)
      .output(returnViewSchema)
      .mutation(({ ctx, input }) => wrap(() => service.record(actorOf(ctx), input))),
    get: founder
      .input(getInputSchema)
      .output(returnViewSchema)
      .query(({ input }) => wrap(() => service.get(input.withdrawalId))),
    list: founder
      .input(listInputSchema)
      .output(z.array(returnViewSchema))
      .query(({ input }) => wrap(() => service.list(input))),
    recredit: founder
      .input(recreditInputSchema)
      .output(returnViewSchema)
      .mutation(({ ctx, input }) => wrap(() => service.recredit(actorOf(ctx), input))),
  });
}
