import { z } from 'zod';
import { actionApprovalConsumeInputSchema, actionApprovalSchema } from '@intafaced/contracts/action-approval';
import { protectedProcedure, router, scopedProcedure, serviceProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { AuthError as GuardError, hasScope, requireMfa } from '@intafaced/auth';
import { IDENTITY_ACTION_APPROVAL_LIST } from '@intafaced/contracts/identity-action-approval-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';
import { ActionApprovalError, type ActionApprovalService } from './auth/action-approval-service.js';
import {
  isInteractiveFounderPrincipal,
  isOperatorPrincipal,
  isTradeOpsOperatorPrincipal,
  mayDecide,
  type ApprovalSubject,
} from './auth/action-approval-audience.js';
import { TradeIdentityAuthError } from './auth/trade-identity-auth.js';
import {
  IDENTITY_ACTION_APPROVAL_REJECT,
  IDENTITY_ACTION_APPROVAL_PROPOSE,
  IDENTITY_ACTION_APPROVAL_APPROVE,
  IDENTITY_ACTION_APPROVAL_POLICIES,
  IDENTITY_ACTION_APPROVAL_REVOKE,
} from '@intafaced/contracts/identity-action-approval-records';

function toTrpc(err: unknown): never {
  if (err instanceof GuardError) {
    throw new TRPCError({
      code: err.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN',
      message: err.message,
      cause: err,
    });
  }
  if (err instanceof ActionApprovalError) {
    const code =
      err.code === 'action_approval.not_found'
        ? 'NOT_FOUND'
        : err.code === 'action_approval.not_requester' ||
            err.code === 'action_approval.service_mismatch' ||
            err.code === 'action_approval.operator_only' ||
            err.code === 'action_approval.trade_ops_only' ||
            err.code === 'action_approval.founder_only' ||
            err.code === 'action_approval.audience_mismatch'
          ? 'FORBIDDEN'
          : err.code === 'action_approval.founders_unavailable'
            ? 'SERVICE_UNAVAILABLE'
            : err.code === 'action_approval.type_not_four_eyes'
              ? 'BAD_REQUEST'
              : 'PRECONDITION_FAILED';
    throw new TRPCError({ code, message: `${err.message} [${err.code}]`, cause: err });
  }
  if (err instanceof TradeIdentityAuthError) {
    throw new TRPCError({ code: 'FORBIDDEN', message: `${err.message} [${err.code}]`, cause: err });
  }
  throw err;
}

const inlineSchema2 = z.object({ approvalId: z.string().min(1).max(128) });

export function createActionApprovalRouter(
  svc: ActionApprovalService,
  deps: {
    readonly privilegedUserIds?: readonly string[];
    readonly assertStaffSessionLive?: (sessionId: string, userId: string) => Promise<void>;
  } = {},
) {
  const privilegedUserIds = deps.privilegedUserIds ?? [];

  async function callerAccess(
    principal: Parameters<typeof isOperatorPrincipal>[0],
  ): Promise<{ operator: boolean; founder: boolean; tradeOps: boolean; adminRead: boolean }> {
    const operator = isOperatorPrincipal(principal, privilegedUserIds);
    const founder = isInteractiveFounderPrincipal(principal) && (await svc.isFounder(principal.userId));
    const tradeOps = isTradeOpsOperatorPrincipal(principal);
    const adminRead = hasScope(principal.scopes, 'admin:read');
    return { operator, founder, tradeOps, adminRead };
  }

  async function assertAudienceFor(
    principal: Parameters<typeof isOperatorPrincipal>[0],
    subject: ApprovalSubject | null,
    whenUnset: 'refuse' | 'default' = 'refuse',
  ): Promise<void> {
    if (subject === null) return;
    const audience = svc.audienceFor(subject, whenUnset);
    if (svc.isGoverned(subject) && !(await inAudience(principal, audience))) {
      throw new ActionApprovalError(
        'this caller is not in the approval policy audience for this action type',
        'action_approval.audience_mismatch',
      );
    }
    if (audience === 'self') return;
    if (audience === 'founder') {
      if (!isInteractiveFounderPrincipal(principal) || !(await svc.isFounder(principal.userId))) {
        throw new ActionApprovalError('this action type is a founder-only action', 'action_approval.founder_only');
      }
      return;
    }
    if (audience === 'trade_ops') {
      if (!isTradeOpsOperatorPrincipal(principal)) {
        throw new ActionApprovalError('this action type is a trade-ops operator action', 'action_approval.trade_ops_only');
      }
      return;
    }
    if (!isOperatorPrincipal(principal, privilegedUserIds)) {
      throw new ActionApprovalError('this action type is an operator action', 'action_approval.operator_only');
    }
  }

  async function inAudience(principal: Parameters<typeof isOperatorPrincipal>[0], audience: string): Promise<boolean> {
    if (audience === 'founder') return isInteractiveFounderPrincipal(principal) && (await svc.isFounder(principal.userId));
    if (audience === 'trade_ops') return isTradeOpsOperatorPrincipal(principal);
    if (audience === 'operator') return isOperatorPrincipal(principal, privilegedUserIds);
    return false;
  }

  async function assertMayDecide(principal: Parameters<typeof isOperatorPrincipal>[0], subject: ApprovalSubject | null): Promise<void> {
    if (subject === null || svc.audienceFor(subject, 'default') !== 'operator') return;
    if (privilegedUserIds.some((id) => id.toLowerCase() === principal.userId.toLowerCase())) return;
    if (!mayDecide(principal.scopes, subject)) {
      throw new ActionApprovalError('this kind of request is decided by another desk', 'action_approval.operator_only');
    }
  }

  async function assertStaffSession(principal: { readonly sid: string; readonly userId: string }): Promise<void> {
    await deps.assertStaffSessionLive?.(principal.sid, principal.userId);
  }

  return router({
    actionApproval: router({
      propose: mountRecord(
        IDENTITY_ACTION_APPROVAL_PROPOSE,
        async ({ ctx, input }) => {
          try {
            await assertAudienceFor(ctx.principal, input);
            requireMfa(ctx.principal);
            await assertStaffSession(ctx.principal);
            return await svc.propose(ctx.principal.userId, input);
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      approve: mountRecord(
        IDENTITY_ACTION_APPROVAL_APPROVE,
        async ({ ctx, input }) => {
          try {
            requireMfa(ctx.principal);
            const subject = await svc.subjectOf(input.approvalId);
            await assertAudienceFor(ctx.principal, subject);
            await assertMayDecide(ctx.principal, subject);
            await assertStaffSession(ctx.principal);
            return await svc.approve(ctx.principal.userId, input.approvalId, input.expectedPayloadHash);
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      reject: mountRecord(
        IDENTITY_ACTION_APPROVAL_REJECT,
        async ({ ctx, input }) => {
          try {
            requireMfa(ctx.principal);
            const subject = await svc.subjectOf(input.approvalId);
            await assertAudienceFor(ctx.principal, subject, 'default');
            await assertMayDecide(ctx.principal, subject);
            await assertStaffSession(ctx.principal);
            return await svc.reject(ctx.principal.userId, input.approvalId);
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      list: mountRecord(
        IDENTITY_ACTION_APPROVAL_LIST,
        async ({ ctx, input }) => {
          const principal = ctx.principal;
          if (!principal) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
          try {
            const access = await callerAccess(principal);
            if (input.view === 'pending' && !access.operator && !access.founder) {
              throw new ActionApprovalError('pending approvals are an operator or founder read', 'action_approval.operator_only');
            }
            return await svc.listForCaller(principal.userId, input.view, input.limit, access);
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      policies: mountRecord(
        IDENTITY_ACTION_APPROVAL_POLICIES,
        async ({ ctx }) => {
          try {
            const access = await callerAccess(ctx.principal);
            if (!access.operator && !access.founder) {
              throw new ActionApprovalError('approval policies are an operator or founder read', 'action_approval.operator_only');
            }
            return { policies: svc.policyEntries() };
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      get: protectedProcedure
        .input(inlineSchema2)
        .output(actionApprovalSchema)
        .query(async ({ ctx, input }) => {
          try {
            return await svc.getForCaller(ctx.principal.userId, input.approvalId, await callerAccess(ctx.principal));
          } catch (err) {
            toTrpc(err);
          }
        }),

      revoke: mountRecord(
        IDENTITY_ACTION_APPROVAL_REVOKE,
        async ({ ctx, input }) => {
          try {
            return await svc.revoke(ctx.principal.userId, input.approvalId);
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      consume: serviceProcedure
        .input(actionApprovalConsumeInputSchema)
        .output(actionApprovalSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await svc.consume(ctx.service as string, input);
          } catch (err) {
            toTrpc(err);
          }
        }),

      consumeForEdge: scopedProcedure('admin:write')
        .input(actionApprovalConsumeInputSchema)
        .output(actionApprovalSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            requireMfa(ctx.principal);
            await assertStaffSession(ctx.principal);
            if (input.targetService !== 'svc-edge') {
              throw new TRPCError({
                code: 'FORBIDDEN',
                message: 'consumeForEdge is only for svc-edge kill-switch approvals',
              });
            }
            return await svc.consume('svc-edge', { ...input, consumerPrincipalId: ctx.principal.userId });
          } catch (err) {
            toTrpc(err);
          }
        }),
    }),
  });
}
