import { router, scopedProcedure } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import type { FounderAuthority } from '../../founder-authority.js';
import { founderProcedure } from '../../namespaces/founder-procedure.js';
import { toTrpcError } from '../../router.js';
import {
  decideInputSchema,
  listForTeamInputSchema,
  policyQueryInputSchema,
  policyViewSchema,
  proposeInputSchema,
  requestViewSchema,
  setPolicyInputSchema,
  settleResultSchema,
} from './schemas.js';
import type { WithdrawalApprovalService } from './service.js';
import {
  PAY_WITHDRAWAL_APPROVAL_LIST,
  PAY_WITHDRAWAL_APPROVAL_GET,
  PAY_WITHDRAWAL_APPROVAL_CANCEL,
} from '@intafaced/contracts/pay-withdrawal-approval-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../../record-refusal.js';
import { founderActorOf as actorOf, makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(toTrpcError);

const inlineSchema1 = z.array(requestViewSchema);

export function createWithdrawalApprovalRouter(service: WithdrawalApprovalService) {
  return router({
    withdrawalApproval: router({
      propose: scopedProcedure('trade:withdraw', { module: 'ledger' })
        .input(proposeInputSchema)
        .output(requestViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.propose(ctx.principal.userId, input))),
      approve: scopedProcedure('trade:withdraw', { module: 'ledger' })
        .input(decideInputSchema)
        .output(requestViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.approve(ctx.principal.userId, input.requestId))),
      reject: scopedProcedure('trade:withdraw', { module: 'ledger' })
        .input(decideInputSchema)
        .output(requestViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.reject(ctx.principal.userId, input.requestId))),
      cancel: mountRecord(
        PAY_WITHDRAWAL_APPROVAL_CANCEL,
        ({ ctx, input }) => wrap(() => service.cancel(ctx.principal.userId, input.requestId)),
        payRefusal,
      ),
      get: mountRecord(
        PAY_WITHDRAWAL_APPROVAL_GET,
        ({ ctx, input }) => wrap(() => service.get(ctx.principal.userId, input.requestId)),
        payRefusal,
      ),
      list: mountRecord(
        PAY_WITHDRAWAL_APPROVAL_LIST,
        ({ ctx, input }) => wrap(() => service.list(ctx.principal.userId, input)),
        payRefusal,
      ),
      listForTeam: scopedProcedure('trade:read', { module: 'ledger' })
        .input(listForTeamInputSchema)
        .output(inlineSchema1)
        .query(({ ctx, input }) => wrap(() => service.listForTeam(ctx.principal.userId, input))),
    }),
  });
}

export type WithdrawalApprovalMountDeps = { readonly service: WithdrawalApprovalService };

const inlineSchema2 = z.object({}).strict();

export function createWithdrawalApprovalFounderRouter(deps: WithdrawalApprovalMountDeps & { founderAuthority: FounderAuthority }) {
  const founder = founderProcedure(deps.founderAuthority);
  return router({
    setPolicy: founder
      .input(setPolicyInputSchema)
      .output(policyViewSchema)
      .mutation(({ ctx, input }) => wrap(() => deps.service.setPolicy(actorOf(ctx), input))),
    policy: founder
      .input(policyQueryInputSchema)
      .output(policyViewSchema.nullable())
      .query(({ input }) => wrap(() => deps.service.policy(input.userId, input.assetId))),
    settleDue: founder
      .input(inlineSchema2)
      .output(settleResultSchema)
      .mutation(({ ctx }) => wrap(() => deps.service.settleDue(actorOf(ctx)))),
  });
}
