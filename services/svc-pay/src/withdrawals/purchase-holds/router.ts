import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { FounderAuthority } from '../../founder-authority.js';
import { founderProcedure, type FounderContext } from '../../namespaces/founder-procedure.js';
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

export type PurchaseHoldMountDeps = Omit<PurchaseHoldRouterDeps, 'founderAuthority'>;

export interface PurchaseHoldRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly now?: () => Date;
}

function actorOf(ctx: unknown): string {
  const id = (ctx as Partial<FounderContext>).founderUserId;
  if (typeof id !== 'string' || id.trim() === '') throw new TRPCError({ code: 'FORBIDDEN', message: 'operator.denied' });
  return id;
}

async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw purchaseHoldToTrpcError(error);
  }
}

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
      .output(z.array(holdViewSchema))
      .query(({ input }) => wrap(() => service.list(input))),
    policy: founder
      .input(z.object({}).strict())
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
