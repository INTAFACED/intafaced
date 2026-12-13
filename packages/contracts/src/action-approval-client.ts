import { createHash } from 'node:crypto';
import {
  actionApprovalConsumeInputSchema,
  actionApprovalSchema,
  founderAttestationVerdict,
  type ActionApproval,
  type ActionApprovalConsumeInput,
  type FounderApprovalSubject,
} from './action-approval.js';
import { serviceCallSigner, type ServiceAuthMode } from './service-auth-http.js';
import type { ServiceName, ServiceSigner } from './service-keys.js';

/** External: tRPC HTTP is `{ result: { data } }`; superjson may wrap `{ json }`. */
export function unwrapTrpcData(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  const envelope = body as { result?: { data?: unknown }; json?: unknown };
  const data = envelope.result?.data ?? body;
  if (data && typeof data === 'object' && 'json' in data) return (data as { json: unknown }).json;
  return data;
}

const REFUSAL_DETAIL_MAX = 300;

export function refusalDetail(text: string): string {
  let message: unknown;
  try {
    const body = JSON.parse(text) as unknown;
    const first = Array.isArray(body) ? body[0] : body;
    const envelope = first as { error?: { message?: unknown; json?: { message?: unknown } }; message?: unknown } | null;
    message = envelope?.error?.message ?? envelope?.error?.json?.message ?? envelope?.message;
  } catch {
    message = text;
  }
  const detail = typeof message === 'string' ? message.split('\n')[0]!.trim() : '';
  return detail.length > REFUSAL_DETAIL_MAX ? `${detail.slice(0, REFUSAL_DETAIL_MAX)}…` : detail;
}

export const IDENTITY_CONSUME_TIMEOUT_MS = 5000;

export const ACTION_APPROVAL_CONSUME_FAILED = 'action_approval.consume_failed' as const;
export const ACTION_APPROVAL_UNWIRED = 'action_approval.identity_unwired' as const;
export const ACTION_APPROVAL_MISSING = 'action_approval.missing' as const;
export const ACTION_APPROVAL_NOT_FOUNDERS = 'action_approval.not_founders' as const;
export const ACTION_APPROVAL_PAYLOAD_MISMATCH = 'action_approval.payload_mismatch' as const;

export type ActionApprovalConsumeErrorCode =
  | typeof ACTION_APPROVAL_UNWIRED
  | typeof ACTION_APPROVAL_MISSING
  | typeof ACTION_APPROVAL_NOT_FOUNDERS
  | typeof ACTION_APPROVAL_PAYLOAD_MISMATCH
  | typeof ACTION_APPROVAL_CONSUME_FAILED;

export class ActionApprovalConsumeError extends Error {
  constructor(
    message: string,
    readonly code: ActionApprovalConsumeErrorCode,
  ) {
    super(message);
    this.name = 'ActionApprovalConsumeError';
  }
}

export interface ActionApprovalConsumer {
  consume(input: ActionApprovalConsumeInput): Promise<ActionApproval>;
}

export function actionPayloadHash(actionType: string, fields: Record<string, string>): string {
  return `sha256:${createHash('sha256')
    .update(JSON.stringify({ actionType, ...fields }))
    .digest('hex')}`;
}

export function unwiredApprovalConsumer(message: string): ActionApprovalConsumer {
  return {
    async consume() {
      throw new ActionApprovalConsumeError(message, ACTION_APPROVAL_UNWIRED);
    },
  };
}

export function stubApprovalConsumer(approverId: string, opts?: { readonly founders?: boolean }): ActionApprovalConsumer {
  return {
    async consume(input) {
      const parsed = actionApprovalConsumeInputSchema.parse(input);
      return actionApprovalSchema.parse({
        ...parsed,
        actionType: parsed.targetId,
        requesterId: 'requester',
        approverId,
        ...(opts?.founders ? { approverIsFounder: true, requesterIsFounder: true } : {}),
        policyVersion: 'v1',
        createdAt: '2026-09-09T12:00:00.000Z',
        expiresAt: '2026-09-09T12:10:00.000Z',
        status: 'CONSUMED',
      });
    },
  };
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

export function assertFounderAudienceAttestation(consumed: ActionApproval, subject: FounderApprovalSubject): void {
  const verdict = founderAttestationVerdict(consumed, subject);
  if (verdict.ok) return;
  throw new ActionApprovalConsumeError(
    verdict.reason === 'missing'
      ? 'a founder-audience action needs identity to attest that the proposer and the approver are both founders'
      : 'the founder attestation does not match a distinct founder pair for this action',
    ACTION_APPROVAL_NOT_FOUNDERS,
  );
}

export const MISSING_OPERATOR = 'missing_operator' as const;

export class DualControlError extends Error {
  readonly code = MISSING_OPERATOR;
  constructor(message: string) {
    super(message);
    this.name = 'DualControlError';
  }
}

export function readConfirmOperatorId(cmd: { readonly confirmOperatorId?: string | null }): string | null {
  const trimmed = cmd.confirmOperatorId?.trim() ?? '';
  return trimmed.length === 0 ? null : trimmed;
}

export function createDualControl(opts: { readonly subject: string; readonly caseInsensitive?: boolean; readonly trimConfirm?: boolean }) {
  const trimConfirm = opts.trimConfirm ?? true;
  const dualControlRefuse = (
    operatorId: string | null,
    confirmOperatorId: string | null,
  ): { readonly code: typeof MISSING_OPERATOR; readonly message: string } | null => {
    const actor = operatorId?.trim() ? operatorId.trim() : null;
    if (actor === null) {
      return { code: MISSING_OPERATOR, message: `operator identity is required; ${opts.subject} does not invent a caller` };
    }
    const confirm = trimConfirm ? readConfirmOperatorId({ confirmOperatorId }) : confirmOperatorId;
    if (confirm === null) {
      return {
        code: MISSING_OPERATOR,
        message: `confirming operator identity is required; ${opts.subject} does not invent a second caller`,
      };
    }
    const same = opts.caseInsensitive ? confirm.toLowerCase() === actor.toLowerCase() : confirm === actor;
    if (same) {
      return {
        code: MISSING_OPERATOR,
        message: `confirming operator must be a distinct identity; ${opts.subject} does not invent a second caller`,
      };
    }
    return null;
  };
  const requireDualControl = (operatorId: string | null, confirmOperatorId: string | null): string => {
    const refuse = dualControlRefuse(operatorId, confirmOperatorId);
    if (refuse) throw new DualControlError(refuse.message);
    return trimConfirm ? (confirmOperatorId?.trim() ?? '') : (confirmOperatorId ?? '');
  };
  return { dualControlRefuse, requireDualControl };
}

export interface IdentityApprovalClientOptions {
  readonly service: string;
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly fail: (message: string, code: typeof ACTION_APPROVAL_CONSUME_FAILED) => Error;
  readonly timeoutMs?: number;
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
}

export function createIdentityApprovalClient(opts: IdentityApprovalClientOptions): {
  consume(input: ActionApprovalConsumeInput): Promise<ActionApproval>;
} {
  const url = opts.baseUrl.replace(/\/$/, '');
  const timeoutMs = opts.timeoutMs ?? IDENTITY_CONSUME_TIMEOUT_MS;
  const authHeadersFor = serviceCallSigner({
    service: opts.service as ServiceName,
    audience: 'svc-identity',
    legacySecret: opts.internalSecret,
    s2s: opts.s2s,
  });
  return {
    async consume(input) {
      const parsed = actionApprovalConsumeInputSchema.parse(input);
      const payload = JSON.stringify(parsed);
      const target = `${url}/trpc/actionApproval.consume`;
      const authHeaders = authHeadersFor(payload, { method: 'POST', url: new URL(target), contentType: 'application/json' });
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const detail = refusalDetail(await res.text().catch(() => ''));
        throw opts.fail(`identity refused consume (${res.status}) ${detail}`.trim(), ACTION_APPROVAL_CONSUME_FAILED);
      }
      let raw: unknown;
      try {
        raw = unwrapTrpcData(await res.json());
      } catch {
        throw opts.fail('identity consume result is not JSON', ACTION_APPROVAL_CONSUME_FAILED);
      }
      const checked = actionApprovalSchema.safeParse(raw);
      if (!checked.success) {
        throw opts.fail('identity consume result is not an action approval', ACTION_APPROVAL_CONSUME_FAILED);
      }
      const approval = checked.data;
      if (
        approval.status !== 'CONSUMED' ||
        approval.approvalId !== parsed.approvalId ||
        approval.operationId !== parsed.operationId ||
        approval.payloadHash !== parsed.payloadHash ||
        approval.targetService !== parsed.targetService ||
        approval.targetId !== parsed.targetId ||
        approval.expectedVersion !== parsed.expectedVersion
      ) {
        throw opts.fail('identity consume result does not match the request or is not CONSUMED', ACTION_APPROVAL_CONSUME_FAILED);
      }
      return approval;
    },
  };
}
