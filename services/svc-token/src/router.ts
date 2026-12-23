import { z } from 'zod';
import { router, publicProcedure, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import {
  tokenAmountSchema as amountString,
  tokenStakeTierSchema as stakeTier,
  tokenStakeViewSchema as stakeOutput,
} from '@intafaced/contracts/token-governance';
import { LedgerError, formatAmount, parseAmount } from '@intafaced/ledger-client';
import {
  ActionApprovalConsumeError,
  consumeTokenApproval,
  unwiredApprovalConsumer,
  type ActionApprovalConsumer,
} from './action-approval-consume.js';
import { DualControlError, requireDualControl } from './dual-control.js';
import { TokenError, feeDiscountLadderToPublish, type TokenService } from './token-service.js';
import { userCopy } from './user-copy.js';
import { feeDiscountSchedulePayload } from './economics/staking.js';
import { mountTokenRecord } from './record-mount.js';
import { TOKEN_ACCESS_OF, TOKEN_FEE_DISCOUNT_GET, TOKEN_LIST_STAKES } from '@intafaced/contracts/token-procedures';

const FEE_DISCOUNT_PUBLISH_ACTION = 'token.fee_discount.publish';

export interface TokenRouterOptions {
  approvals?: ActionApprovalConsumer;
}

function toTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof DualControlError || err instanceof ActionApprovalConsumeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof LedgerError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: userCopy(err.code), cause: err });
  }
  if (err instanceof TokenError) {
    const message = err.code === 'token.params_unset' ? userCopy(err.code, err.config ? { config: err.config } : {}) : userCopy(err.code);
    switch (err.code) {
      case 'token.stake_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message, cause: err });
      case 'token.fee_discount_stale':
        return new TRPCError({ code: 'CONFLICT', message, cause: err });
      case 'token.fee_discount_invalid':
        return new TRPCError({ code: 'BAD_REQUEST', message: `${message} ${err.message}`, cause: err });
      case 'token.params_unset':
      case 'token.stakes_list_limit_unset':
      case 'token.stake_ledger_mismatch':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
    }
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: userCopy('error.generic'), cause: err });
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toTrpcError(err);
  }
}

function assertSelf(principalUserId: string | undefined, ownerId: string): void {
  if (principalUserId !== ownerId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('error.forbidden') });
  }
}

function stakeToWire(s: {
  id: string;
  userId: string;
  amount: bigint;
  tier: 'flex' | 'm3' | 'm12';
  startedAt: Date;
  unlocksAt: Date | null;
  status: 'pending' | 'active' | 'unstaking' | 'closed';
}) {
  return {
    id: s.id,
    userId: s.userId,
    amount: formatAmount(s.amount),
    tier: s.tier,
    startedAt: s.startedAt.toISOString(),
    unlocksAt: s.unlocksAt?.toISOString() ?? null,
    status: s.status,
  };
}

const healthOutput = z.object({ ok: z.boolean(), service: z.literal('svc-token') });
const stakeInput = z.object({
  amount: amountString,
  tier: stakeTier,
  stakeId: z.string().guid(),
});
const unstakeInput = z.object({ stakeId: z.string().guid() });
const publishInput = z.object({
  schedule: z
    .object({
      basis: z.literal('staked'),
      tiers: z
        .array(z.object({ minStake: z.string().min(1).max(64), discountBps: z.number().int() }).strict())
        .min(1)
        .max(32),
    })
    .strict(),
  expectedVersion: z.string().min(1).max(80),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
});
const publishOutput = z.object({
  schedule: z.object({
    basis: z.literal('staked'),
    tiers: z.array(z.object({ minStake: z.string(), discountBps: z.number().int() })),
  }),
  version: z.string(),
  previousVersion: z.string(),
  confirmOperatorId: z.string(),
});

export function createTokenRouter(token: TokenService, options: TokenRouterOptions = {}) {
  const approvals = options.approvals ?? unwiredApprovalConsumer();

  return router({
    health: publicProcedure.output(healthOutput).query(() => ({ ok: true, service: 'svc-token' as const })),

    accessOf: mountTokenRecord(TOKEN_ACCESS_OF, async ({ ctx }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        const access = await token.accessOf(userId);
        return {
          staked: formatAmount(access.staked),
          tier: access.tier.name,
          feeDiscountBps: access.feeDiscountBps,
        };
      }),
    ),

    stake: scopedProcedure('token:stake', { module: 'token' })
      .input(stakeInput)
      .output(stakeOutput)
      .mutation(async ({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });

          const amount = parseAmount(input.amount);
          if (amount <= 0n) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Stake amount must be positive' });
          }

          const stake = await token.stake({
            userId,
            amount,
            tier: input.tier,
            stakeId: input.stakeId,
          });
          return stakeToWire(stake);
        }),
      ),

    unstake: scopedProcedure('token:stake', { module: 'token' })
      .input(unstakeInput)
      .output(stakeOutput)
      .mutation(async ({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });

          const existing = await token.getStake(input.stakeId);
          if (!existing) throw new TokenError(`Stake ${input.stakeId} not found`, 'token.stake_not_found');
          assertSelf(userId, existing.userId);

          const stake = await token.unstake(input.stakeId);
          return stakeToWire(stake);
        }),
      ),

    listStakes: mountTokenRecord(TOKEN_LIST_STAKES, async ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        const stakes = await token.listStakes(userId, input.status, input.limit);
        return stakes.map(stakeToWire);
      }),
    ),

    feeDiscount: router({
      get: mountTokenRecord(TOKEN_FEE_DISCOUNT_GET, () => guard(() => token.feeDiscountScheduleRow())),
      publish: scopedProcedure('admin:write')
        .input(publishInput)
        .output(publishOutput)
        .mutation(({ ctx, input }) =>
          guard(async () => {
            feeDiscountLadderToPublish(input.schedule);
            const stored = await token.feeDiscountScheduleRow();
            if (stored.version !== input.expectedVersion) {
              throw new TokenError(
                `expectedVersion ${input.expectedVersion} is stale; the stored schedule is ${stored.version}`,
                'token.fee_discount_stale',
              );
            }
            const consumed = await consumeTokenApproval(
              approvals,
              input,
              FEE_DISCOUNT_PUBLISH_ACTION,
              { schedule: feeDiscountSchedulePayload(input.schedule), expectedVersion: input.expectedVersion },
              input.expectedVersion,
            );
            const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);
            const result = await token.publishFeeDiscountSchedule({ schedule: input.schedule, expectedVersion: input.expectedVersion });
            return { ...result, confirmOperatorId };
          }),
        ),
    }),
  });
}

export type TokenRouter = ReturnType<typeof createTokenRouter>;
