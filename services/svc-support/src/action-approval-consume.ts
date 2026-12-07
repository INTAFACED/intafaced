/**
 * svc-support consumes identity-issued action-bound approval for desk configuration (survey settings, contact channels,
 * attachment settings, help centre, request forms/fields, response targets and shared macros).
 * svc-support is not an operator target in identity, so identity issues these to founders only.
 * Two names in one body are not this.
 */
import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import type { ActionApproval, ActionApprovalConsumeInput, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createIdentityApprovalClient as createSharedIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';

export const ACTION_APPROVAL_UNWIRED = 'action_approval.identity_unwired' as const;
export const ACTION_APPROVAL_MISSING = 'action_approval.missing' as const;

export class ActionApprovalConsumeError extends Error {
  constructor(
    message: string,
    readonly code: typeof ACTION_APPROVAL_UNWIRED | typeof ACTION_APPROVAL_MISSING | 'action_approval.consume_failed',
  ) {
    super(message);
    this.name = 'ActionApprovalConsumeError';
  }
}

export interface ActionApprovalConsumer {
  consume(input: ActionApprovalConsumeInput): Promise<ActionApproval>;
}

export function supportActionPayloadHash(actionType: string, fields: Record<string, string>): string {
  const payload = JSON.stringify({ actionType, ...fields });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

export function unwiredApprovalConsumer(): ActionApprovalConsumer {
  return {
    async consume() {
      throw new ActionApprovalConsumeError(
        'IDENTITY_URL is unpublished; support settings do not invent a second person',
        ACTION_APPROVAL_UNWIRED,
      );
    },
  };
}

/** `s2s` is the service's own key once S2S is on (undefined: the shared secret alone); keypair mode refuses a call without it. */
export function createIdentityApprovalClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ActionApprovalConsumer {
  return createSharedIdentityApprovalClient({
    s2s,
    service: 'svc-support',
    baseUrl,
    internalSecret,
    fail: (message, code) => new ActionApprovalConsumeError(message, code),
  });
}

function readApprovalIds(cmd: { readonly approvalId?: string | null; readonly operationId?: string | null }): {
  readonly approvalId: string;
  readonly operationId: string;
} {
  const approvalId = cmd.approvalId?.trim() ?? '';
  const operationId = cmd.operationId?.trim() ?? '';
  if (!approvalId || !operationId) {
    throw new ActionApprovalConsumeError(
      'approvalId and operationId are required; a typed-in second name is not approval',
      ACTION_APPROVAL_MISSING,
    );
  }
  return { approvalId, operationId };
}

/** The consumed second-person approval recorded alongside the settings audit row. */
export interface ConsumedSupportApproval {
  readonly approvedBy: string;
  readonly approvalId: string;
}

/**
 * Dual control for every lead-only desk settings procedure in svc-support: consume an identity-issued
 * action approval bound to this exact action type and payload hash, refusing missing, mismatched, reused
 * or self-approved requests with `PRECONDITION_FAILED`.
 */
export async function consumeSupportApproval(
  approvals: ActionApprovalConsumer,
  opts: {
    readonly input: { readonly approvalId?: string | null; readonly operationId?: string | null };
    readonly actionType: string;
    readonly payloadHash: string;
    readonly requestId: string;
    readonly actorId: string;
  },
): Promise<ConsumedSupportApproval> {
  try {
    const ids = readApprovalIds(opts.input);
    const consumed = await approvals.consume({
      approvalId: ids.approvalId,
      operationId: ids.operationId,
      payloadHash: opts.payloadHash,
      targetService: 'svc-support',
      targetId: opts.actionType,
      expectedVersion: '1',
      requestId: opts.requestId,
      consumerPrincipalId: opts.actorId,
    });
    if (
      consumed.targetService !== 'svc-support' ||
      consumed.targetId !== opts.actionType ||
      consumed.payloadHash !== opts.payloadHash ||
      consumed.approvalId !== ids.approvalId ||
      consumed.status !== 'CONSUMED'
    ) {
      throw new ActionApprovalConsumeError('the approval is for a different action', 'action_approval.consume_failed');
    }
    if (!consumed.approverId || consumed.approverId === opts.actorId) {
      throw new ActionApprovalConsumeError('a second person must approve; self-approval is refused', 'action_approval.consume_failed');
    }
    return { approvedBy: consumed.approverId, approvalId: ids.approvalId };
  } catch (err) {
    if (err instanceof ActionApprovalConsumeError) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `${err.message} [${err.code}]`, cause: err });
    }
    throw err;
  }
}
