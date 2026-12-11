import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { ActionApprovalConsumer } from '../action-approval-consume.js';
import type { FounderAuthority } from '../founder-authority.js';
import { founderProcedure, type FounderContext } from '../namespaces/founder-procedure.js';
import { PayGuardRefusal } from '../seams/guards.js';
import { limitChangeToTrpcError } from './change-errors.js';
import {
  limitChangeInputSchema,
  limitEventViewSchema,
  limitHistoryInputSchema,
  limitPreviewInputSchema,
  limitPreviewSchema,
  limitViewSchema,
} from './change-schemas.js';
import { LimitChangeService } from './change-service.js';
import { GUARD_WITHDRAWAL_LIMITS_UNWIRED, type WithdrawalLimitReader } from './reader.js';
import { PAY_FOUNDER_ADMIN_LIMITS_LIST, PAY_FOUNDER_ADMIN_LIMITS_CUSTOMER } from '@intafaced/contracts/pay-founder-admin-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';

export type WithdrawalLimitsMountDeps = Omit<WithdrawalLimitsRouterDeps, 'founderAuthority'>;

export interface WithdrawalLimitsRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly approvals: ActionApprovalConsumer;
  readonly reader?: WithdrawalLimitReader;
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
    throw limitChangeToTrpcError(error);
  }
}

export function createWithdrawalLimitsRouter(deps: WithdrawalLimitsRouterDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const service = new LimitChangeService({ sql: deps.sql, approvals: deps.approvals });
  return router({
    list: mountRecord(PAY_FOUNDER_ADMIN_LIMITS_LIST, () => wrap(() => service.list()), { refusalOf: payRefusal, founder }),
    history: founder
      .input(limitHistoryInputSchema)
      .output(z.array(limitEventViewSchema))
      .query(({ input }) => wrap(() => service.history(input.tier, input.assetId, input.limit))),
    preview: founder
      .input(limitPreviewInputSchema)
      .output(limitPreviewSchema)
      .query(({ input }) => wrap(() => service.preview(input))),
    customer: mountRecord(
      PAY_FOUNDER_ADMIN_LIMITS_CUSTOMER,
      ({ input }) =>
        wrap(async () => {
          if (!deps.reader) throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMITS_UNWIRED, 'unavailable');
          return deps.reader.allowance(input.userId, input.assetId);
        }),
      { refusalOf: payRefusal, founder },
    ),
    change: founder
      .input(limitChangeInputSchema)
      .output(limitViewSchema)
      .mutation(({ ctx, input }) => wrap(() => service.change(actorOf(ctx), input))),
  });
}
export type WithdrawalLimitsRouter = ReturnType<typeof createWithdrawalLimitsRouter>;
