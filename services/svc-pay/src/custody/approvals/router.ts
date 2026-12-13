import { router } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import type { founderProcedure } from '../../namespaces/founder-procedure.js';
import { custodyApprovalToTrpcError } from './errors.js';
import {
  approverViewSchema,
  configProposeInputSchema,
  decideInputSchema,
  initiateInputSchema,
  quorumQueryInputSchema,
  quorumViewSchema,
  registerApproverInputSchema,
  revokeApproverInputSchema,
  setQuorumInputSchema,
  settleResultSchema,
  taskViewSchema,
} from './schemas.js';
import type { CustodyApprovalService } from './service.js';
import {
  PAY_FOUNDER_ADMIN_CUSTODY_APPROVERS_PENDING,
  PAY_FOUNDER_ADMIN_CUSTODY_TASKS_LIST,
  PAY_FOUNDER_ADMIN_CUSTODY_APPROVERS_LIST,
  PAY_FOUNDER_ADMIN_CUSTODY_TASKS_GET,
  PAY_FOUNDER_ADMIN_CUSTODY_TASKS_CANCEL,
  PAY_FOUNDER_ADMIN_CUSTODY_TASKS_APPROVE,
  PAY_FOUNDER_ADMIN_CUSTODY_TASKS_REJECT,
} from '@intafaced/contracts/pay-founder-admin-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../../record-refusal.js';
import { makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(custodyApprovalToTrpcError);

const inlineSchema1 = z.object({}).strict();

export function createCustodyApprovalRouters(
  founder: ReturnType<typeof founderProcedure>,
  service: CustodyApprovalService,
  actorOf: (ctx: unknown) => string,
) {
  return {
    tasks: router({
      initiate: founder
        .input(initiateInputSchema)
        .output(taskViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.initiate(actorOf(ctx), input))),
      approve: mountRecord(
        PAY_FOUNDER_ADMIN_CUSTODY_TASKS_APPROVE,
        ({ ctx, input }) => wrap(() => service.approve(actorOf(ctx), input.taskId, input.payloadHash)),
        { refusalOf: payRefusal, founder },
      ),
      reject: mountRecord(
        PAY_FOUNDER_ADMIN_CUSTODY_TASKS_REJECT,
        ({ ctx, input }) => wrap(() => service.reject(actorOf(ctx), input.taskId, input.payloadHash)),
        { refusalOf: payRefusal, founder },
      ),
      cancel: mountRecord(
        PAY_FOUNDER_ADMIN_CUSTODY_TASKS_CANCEL,
        ({ ctx, input }) => wrap(() => service.cancel(actorOf(ctx), input.taskId)),
        { refusalOf: payRefusal, founder },
      ),
      get: mountRecord(PAY_FOUNDER_ADMIN_CUSTODY_TASKS_GET, ({ ctx, input }) => wrap(() => service.get(actorOf(ctx), input.taskId)), {
        refusalOf: payRefusal,
        founder,
      }),
      list: mountRecord(PAY_FOUNDER_ADMIN_CUSTODY_TASKS_LIST, ({ ctx, input }) => wrap(() => service.list(actorOf(ctx), input)), {
        refusalOf: payRefusal,
        founder,
      }),
      settleDue: founder
        .input(inlineSchema1)
        .output(settleResultSchema)
        .mutation(({ ctx }) => wrap(() => service.settleDue(actorOf(ctx)))),
    }),
    config: router({
      propose: founder
        .input(configProposeInputSchema)
        .output(taskViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.proposeConfig(actorOf(ctx), input))),
      approve: founder
        .input(decideInputSchema)
        .output(taskViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.approve(actorOf(ctx), input.taskId, input.payloadHash, 'config'))),
      reject: founder
        .input(decideInputSchema)
        .output(taskViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.reject(actorOf(ctx), input.taskId, input.payloadHash, 'config'))),
    }),
    approvers: router({
      register: founder
        .input(registerApproverInputSchema)
        .output(approverViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.registerApprover(actorOf(ctx), input))),
      revoke: founder
        .input(revokeApproverInputSchema)
        .output(approverViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.revokeApprover(actorOf(ctx), input.userId))),
      list: mountRecord(PAY_FOUNDER_ADMIN_CUSTODY_APPROVERS_LIST, () => wrap(() => service.listApprovers()), {
        refusalOf: payRefusal,
        founder,
      }),
      pending: mountRecord(
        PAY_FOUNDER_ADMIN_CUSTODY_APPROVERS_PENDING,
        ({ ctx, input }) => wrap(() => service.pending(actorOf(ctx), input)),
        { refusalOf: payRefusal, founder },
      ),
    }),
    approvalSettings: router({
      setQuorum: founder
        .input(setQuorumInputSchema)
        .output(quorumViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.setQuorum(actorOf(ctx), input))),
      quorum: founder
        .input(quorumQueryInputSchema)
        .output(quorumViewSchema.nullable())
        .query(({ input }) => wrap(() => service.quorum(input.kind))),
    }),
  };
}
