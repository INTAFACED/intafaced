import { createHash } from 'node:crypto';
import type { ActionApproval, ActionApprovalConsumeInput, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { actionApprovalConsumeInputSchema, actionApprovalSchema } from '@intafaced/contracts/action-approval';
import { createIdentityApprovalClient as createSharedIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';

export const ACTION_APPROVAL_UNWIRED = 'action_approval.identity_unwired' as const;
export const ACTION_APPROVAL_MISSING = 'action_approval.missing' as const;
export const ACTION_APPROVAL_NOT_FOUNDERS = 'action_approval.not_founders' as const;
export const ACTION_APPROVAL_PAYLOAD_MISMATCH = 'action_approval.payload_mismatch' as const;

export class ActionApprovalConsumeError extends Error {
  constructor(
    message: string,
    readonly code:
      | typeof ACTION_APPROVAL_UNWIRED
      | typeof ACTION_APPROVAL_MISSING
      | typeof ACTION_APPROVAL_NOT_FOUNDERS
      | typeof ACTION_APPROVAL_PAYLOAD_MISMATCH
      | 'action_approval.consume_failed',
  ) {
    super(message);
    this.name = 'ActionApprovalConsumeError';
  }
}

export interface ActionApprovalConsumer {
  consume(input: ActionApprovalConsumeInput): Promise<ActionApproval>;
}

export type PayApprovalDigestVersion = 'v1' | 'v2';

export const PAY_APPROVAL_DIGEST_V1 = '1' as const;
export const PAY_APPROVAL_DIGEST_V2 = '2' as const;

export interface PayApprovalDigest {
  readonly version: PayApprovalDigestVersion;
  readonly expectedVersion: typeof PAY_APPROVAL_DIGEST_V1 | typeof PAY_APPROVAL_DIGEST_V2;
  readonly payloadHash: string;
}

export function payActionPayloadHashV1(actionType: string, fields: Record<string, string>): string {
  const payload = JSON.stringify({ actionType, ...fields });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

export function payActionPayloadHashV2(actionType: string, fields: Record<string, string>): string {
  const sortedEntries: ReadonlyArray<readonly [string, string]> = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonical = JSON.stringify({ actionType, fields: sortedEntries });
  return `sha256:${createHash('sha256').update('pay-approval-digest:v2\0').update(canonical).digest('hex')}`;
}

export function payActionApprovalDigest(
  actionType: string,
  fields: Record<string, string>,
  version: PayApprovalDigestVersion = 'v1',
): PayApprovalDigest {
  if (version === 'v2') {
    return {
      version: 'v2',
      expectedVersion: PAY_APPROVAL_DIGEST_V2,
      payloadHash: payActionPayloadHashV2(actionType, fields),
    };
  }
  return {
    version: 'v1',
    expectedVersion: PAY_APPROVAL_DIGEST_V1,
    payloadHash: payActionPayloadHashV1(actionType, fields),
  };
}

export function payActionPayloadHash(actionType: string, fields: Record<string, string>): string {
  return payActionPayloadHashV1(actionType, fields);
}

export function unwiredApprovalConsumer(): ActionApprovalConsumer {
  return {
    async consume() {
      throw new ActionApprovalConsumeError(
        'IDENTITY_URL is unpublished; operator mutate does not invent a second person',
        ACTION_APPROVAL_UNWIRED,
      );
    },
  };
}

export function stubApprovalConsumer(approverId: string): ActionApprovalConsumer {
  return {
    async consume(input) {
      const parsed = actionApprovalConsumeInputSchema.parse(input);
      return actionApprovalSchema.parse({
        ...parsed,
        actionType: parsed.targetId,
        requesterId: 'requester',
        approverId,
        approverIsFounder: true,
        requesterIsFounder: true,
        policyVersion: 'v1',
        createdAt: '2026-09-09T12:00:00.000Z',
        expiresAt: '2026-09-09T12:10:00.000Z',
        status: 'CONSUMED',
      });
    },
  };
}

export function createIdentityApprovalClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ActionApprovalConsumer {
  return createSharedIdentityApprovalClient({
    s2s,
    service: 'svc-pay',
    baseUrl,
    internalSecret,
    timeoutMs: 2_000,
    fail: (message, code) =>
      new ActionApprovalConsumeError(message, message.includes(ACTION_APPROVAL_PAYLOAD_MISMATCH) ? ACTION_APPROVAL_PAYLOAD_MISMATCH : code),
  });
}

export function readApprovalIds(cmd: { readonly approvalId?: string | null; readonly operationId?: string | null }): {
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

export interface ConsumePayApprovalOptions {
  readonly acceptedVersions?: readonly PayApprovalDigestVersion[];
}

export async function consumePayApproval(
  approvals: ActionApprovalConsumer,
  cmd: {
    readonly approvalId?: string | null;
    readonly operationId?: string | null;
    readonly digestVersion?: PayApprovalDigestVersion | null;
  },
  actionType: string,
  fields: Record<string, string>,
  options: ConsumePayApprovalOptions = {},
): Promise<string> {
  const ids = readApprovalIds(cmd);
  const rawVersions: readonly PayApprovalDigestVersion[] = cmd.digestVersion
    ? [cmd.digestVersion]
    : options.acceptedVersions && options.acceptedVersions.length > 0
      ? options.acceptedVersions
      : ['v1'];
  const versions = [...new Set(rawVersions)];

  let consumed: ActionApproval | null = null;
  let lastMismatch: unknown = null;
  for (let i = 0; i < versions.length; i++) {
    const version = versions[i];
    if (!version) continue;
    const digest = payActionApprovalDigest(actionType, fields, version);
    try {
      consumed = await approvals.consume({
        approvalId: ids.approvalId,
        operationId: ids.operationId,
        payloadHash: digest.payloadHash,
        targetService: 'svc-pay',
        targetId: actionType,
        expectedVersion: digest.expectedVersion,
      });
      break;
    } catch (err) {
      const isMismatch = err instanceof ActionApprovalConsumeError && err.code === ACTION_APPROVAL_PAYLOAD_MISMATCH;
      if (isMismatch && i + 1 < versions.length) {
        lastMismatch = err;
        continue;
      }
      throw err;
    }
  }
  if (!consumed) {
    throw lastMismatch instanceof Error
      ? lastMismatch
      : new ActionApprovalConsumeError('payload hash does not match the approved action', ACTION_APPROVAL_PAYLOAD_MISMATCH);
  }
  const approver = consumed.approverId?.trim() ?? '';
  if (consumed.status !== 'CONSUMED' || !approver) {
    throw new ActionApprovalConsumeError('Identity did not return a consumed approval with an approver', 'action_approval.consume_failed');
  }
  if (approver.toLowerCase() === consumed.requesterId.trim().toLowerCase()) {
    throw new ActionApprovalConsumeError('the proposer cannot be the approver of a pay action', ACTION_APPROVAL_NOT_FOUNDERS);
  }
  if (consumed.approverIsFounder !== true || consumed.requesterIsFounder !== true) {
    throw new ActionApprovalConsumeError(
      'a pay action needs a proposer and an approver who are both founders; identity did not attest that',
      ACTION_APPROVAL_NOT_FOUNDERS,
    );
  }
  return approver;
}
