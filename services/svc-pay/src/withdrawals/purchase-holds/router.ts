import { router } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { FounderAuthority } from '../../founder-authority.js';
import { founderProcedure } from '../../namespaces/founder-procedure.js';
import { purchaseHoldToTrpcError } from './errors.js';
import {
  holdViewSchema,
  listInputSchema,
  policyViewSchema,
  recordInputSchema,
  releaseDueInputSchema,
  releaseResultSchema,
  setPolicyInputSchema,
} from './schemas.js';
import { PurchaseHoldService } from './service.js';
import { founderActorOf as actorOf, makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

export type PurchaseHoldMountDeps = Omit<PurchaseHoldRouterDeps, 'founderAuthority'>;

export interface PurchaseHoldRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly now?: () => Date;
}

const wrap = makeTrpcWrap(purchaseHoldToTrpcError);

const inlineSchema1 = z.array(holdViewSchema);
const inlineSchema2 = z.object({}).strict();

export function createPurchaseHoldRouter(deps: PurchaseHoldRouterDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const service = new PurchaseHoldService({ sql: deps.sql, now: deps.now });
  return router({
    record: founder
      .input(recordInputSchema)
      .output(holdViewSchema)
      .mutation(({ ctx, input }) => wrap(() => service.record(actorOf(ctx), input))),
    list: founder
      .input(listInputSchema)
      .output(inlineSchema1)
      .query(({ input }) => wrap(() => service.list(input))),
    policy: founder
      .input(inlineSchema2)
      .output(policyViewSchema)
      .query(() => wrap(() => service.policy())),
    setPolicy: founder
      .input(setPolicyInputSchema)
      .output(policyViewSchema)
      .mutation(({ ctx, input }) => wrap(() => service.setPolicy(actorOf(ctx), input))),
    releaseDue: founder
      .input(releaseDueInputSchema)
      .output(releaseResultSchema)
      .mutation(({ ctx }) => wrap(() => service.releaseDue(actorOf(ctx)))),
  });
}
