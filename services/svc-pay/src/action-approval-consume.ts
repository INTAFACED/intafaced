/**
 * Pay consumes identity-issued action-bound approval (HMAC).
 * Two names in one body are not this.
 */
import { createHash } from 'node:crypto';
import type { ActionApproval, ActionApprovalConsumeInput, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { actionApprovalConsumeInputSchema, actionApprovalSchema } from '@intafaced/contracts/action-approval';
import { createIdentityApprovalClient as createSharedIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';

export const ACTION_APPROVAL_UNWIRED = 'action_approval.identity_unwired' as const;
export const ACTION_APPROVAL_MISSING = 'action_approval.missing' as const;
/** The approval was not approved by a distinct founder who proposed-and-approved as a founder pair. */
export const ACTION_APPROVAL_NOT_FOUNDERS = 'action_approval.not_founders' as const;
/** Identity refused because the consume hash is not the hash the second founder approved. */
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
  /** Value bound to identity's `expectedVersion` so v1 and v2 approvals are version-separated. */
  readonly expectedVersion: typeof PAY_APPROVAL_DIGEST_V1 | typeof PAY_APPROVAL_DIGEST_V2;
  readonly payloadHash: string;
}

/**
 * Legacy v1 approval digest (`JSON.stringify({ actionType, ...fields })`).
 * Retained verbatim so outstanding approvals and existing callers remain valid.
 */
export function payActionPayloadHashV1(actionType: string, fields: Record<string, string>): string {
  const payload = JSON.stringify({ actionType, ...fields });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

/**
 * Canonical v2 approval digest.
 *
 * Domain-separated from v1 (`pay-approval-digest:v2\0`), independent of key insertion
 * order, and structurally separated from `actionType` so a field key named `actionType`
 * or `__proto__` can never shadow or drop bound body fields.
 */
export function payActionPayloadHashV2(actionType: string, fields: Record<string, string>): string {
  const sortedEntries: ReadonlyArray<readonly [string, string]> = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonical = JSON.stringify({ actionType, fields: sortedEntries });
  return `sha256:${createHash('sha256').update('pay-approval-digest:v2\0').update(canonical).digest('hex')}`;
}

/**
 * Compute an explicit versioned approval digest for producer/consumer transitions.
 * Defaults to `v1` so callers opt in to `v2` explicitly rather than silently replacing v1.
 */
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

/** Existing v1 digest entrypoint — kept intact; never silently replaced. */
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

/** `s2s` is the service's own key once S2S is on (undefined: the shared secret alone); keypair mode refuses a call without it. */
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
    // Identity names a payload mismatch in the refusal text; keep it typed for the caller.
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

/**
 * Consume before mutate. Returns the authentic approver id for wire echo.
 *
 * Every pay action is a founder-only approval: the proposer and the approver must be two different people who are both
 * founders. Identity decides who is a founder (the live founder entitlement) and re-checks it when it consumes, so an
 * approval made before that rule existed is refused there. Pay does not trust the approver id alone: it requires
 * identity's attestation on the consumed row, refuses a requester who approved their own action, and refuses when the
 * attestation is missing or false (an identity that does not send it fails closed). Nothing is grandfathered.
 */
export interface ConsumePayApprovalOptions {
  /**
   * Ordered digest versions accepted during a versioned producer/consumer transition
   * (for example `['v2', 'v1']`). Ignored when `cmd.digestVersion` explicitly names one version.
   * Fallback runs ONLY on `action_approval.payload_mismatch` so every attempt stays body-bound
   * and outstanding v1 approvals remain valid while v2 rolls out.
   */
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
