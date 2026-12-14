import {
  QUANT_APPROVAL_DECIDED,
  QUANT_APPROVAL_HASH_STALE,
  QUANT_APPROVAL_NOT_FOUND,
  QUANT_APPROVAL_NOT_REVIEWER,
  QUANT_APPROVAL_POLICY_UNSET,
  QUANT_APPROVAL_SELF_REVIEW,
  QuantError,
} from '../errors.js';
import { quantApprovalPolicySchema } from '@intafaced/contracts/quant-research';
import { publicJurisdictionProcedure, router } from '@intafaced/contracts/trpc';
import {
  QUANT_APPROVAL_DECIDE,
  QUANT_APPROVAL_GET,
  QUANT_APPROVAL_POLICY_SET,
  QUANT_APPROVAL_REQUEST,
} from '@intafaced/contracts/quant-approval-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { z } from 'zod';
import { quantRefusal, toTrpc, accountField, missingStrategy, type QuantCore } from './core.js';

const inlineSchema1 = z.object({ ...accountField }).optional();

export function approvalRoutes(core: QuantCore) {
  const { strategies, now, approvals, approvalHashOf, approvalStrategy, approvalStateOf, accountOf } = core;
  return router({
    policy: router({
      get: publicJurisdictionProcedure('quant', 'fiat')
        .input(inlineSchema1)
        .output(quantApprovalPolicySchema)
        .query(async ({ input, ctx }) => {
          try {
            const policy = await approvals.policy(accountOf(ctx, input?.accountId));
            return { required: policy ? policy.required : null, setAt: policy?.setAt ?? null };
          } catch (err) {
            toTrpc(err);
          }
        }),
      set: mountRecord(
        QUANT_APPROVAL_POLICY_SET,
        async ({ input, ctx }) => {
          try {
            const accountId = accountOf(ctx, input.accountId);
            const stored = await approvals.setPolicy({
              accountId,
              required: input.required,
              key: `quant.approval_policy:${accountId}:${input.idempotencyKey}`,
              actor: ctx.principal?.userId ?? accountId,
              at: new Date(now()),
            });
            return { required: stored.required, setAt: stored.setAt };
          } catch (err) {
            toTrpc(err);
          }
        },
        quantRefusal,
      ),
    }),

    get: mountRecord(
      QUANT_APPROVAL_GET,
      async ({ input, ctx }) => {
        try {
          return await approvalStateOf(accountOf(ctx, input.accountId), input.strategyId);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    request: mountRecord(
      QUANT_APPROVAL_REQUEST,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await strategies.get({ accountId, id: input.strategyId });
          if (!found || found.deletedAt) missingStrategy();
          const policy = await approvals.policy(accountId);
          if (!policy) {
            throw new QuantError(QUANT_APPROVAL_POLICY_UNSET, 'this account has not set whether live use needs an independent review');
          }
          const hash = await approvalHashOf(found, input.strategyVersion);
          await approvals.request({
            key: `quant.approval:${found.id}:v${input.strategyVersion}:${hash.slice(0, 8)}:request`,
            accountId,
            strategyId: found.id,
            strategyVersion: input.strategyVersion,
            contentHash: hash,
            requester: ctx.principal?.userId ?? accountId,
            requestedAt: new Date(now()).toISOString(),
          });
          return await approvalStateOf(accountId, found.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    decide: mountRecord(
      QUANT_APPROVAL_DECIDE,
      async ({ input, ctx }) => {
        try {
          const callerId = accountOf(ctx, input.accountId);
          const { found, member } = await approvalStrategy(callerId, input.strategyId);
          const row = await approvals.get(input.approvalId);
          if (!row || row.strategyId !== found.id) throw new QuantError(QUANT_APPROVAL_NOT_FOUND, 'approval request not found');
          const callerPerson = ctx.principal?.userId ?? callerId;
          if (callerId === row.requester || callerPerson === row.requester || callerId === found.accountId) {
            throw new QuantError(
              QUANT_APPROVAL_SELF_REVIEW,
              'a different member must review this version; you cannot approve your own request',
            );
          }
          if (!member) throw new QuantError(QUANT_APPROVAL_NOT_REVIEWER, 'only a teammate this strategy is shared with can review it');
          if (row.decision !== 'pending') {
            if (row.reviewer === callerId && row.decision === input.decision) return await approvalStateOf(callerId, found.id);
            throw new QuantError(QUANT_APPROVAL_DECIDED, `this request was already ${row.decision}`);
          }
          if (
            !found.versions.some((v) => v.version === row.strategyVersion) ||
            (await approvalHashOf(found, row.strategyVersion)) !== row.contentHash
          ) {
            throw new QuantError(
              QUANT_APPROVAL_HASH_STALE,
              `version ${row.strategyVersion} changed after this request; ask for a new review`,
            );
          }
          const decided = await approvals.decide({
            id: row.id,
            reviewer: callerId,
            decision: input.decision,
            reason: input.reason,
            at: new Date(now()),
          });
          if (!decided) {
            const again = await approvals.get(row.id);
            if (!(again?.reviewer === callerId && again.decision === input.decision)) {
              throw new QuantError(QUANT_APPROVAL_DECIDED, 'this request was already decided');
            }
          }
          return await approvalStateOf(callerId, found.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
  });
}
