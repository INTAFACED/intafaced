import 'server-only';
import { type ActionApprovalPolicyEntry } from '@intafaced/contracts';
import { type StaffEntry } from '@intafaced/contracts/identity-staff';
import {
  codeInText,
  type ExecuteFn,
  type ExecuteReply,
  explainRefusal,
  failureRefusal,
  type FounderCallContext,
  isKnownCode,
  type Part,
  partFrom,
  payloadHashFor,
  founderRecordCall,
} from '@/lib/desk';
import { IDENTITY_STAFF_LIST, IDENTITY_STAFF_INVITE } from '@intafaced/contracts/identity-staff-procedures';
import { IDENTITY_APPROVAL_POLICY_ROWS, IDENTITY_APPROVAL_POLICY_SET } from '@intafaced/contracts/identity-approval-policy-procedures';

const forbidden = 'svc-identity did not accept your founder session for this read. It needs a live founder signed in with a second factor.';

export interface PolicyRowsView {
  readonly asOf: string;
  readonly policies: Part<readonly ActionApprovalPolicyEntry[]>;
}

export async function loadPolicyRows(ctx: FounderCallContext): Promise<PolicyRowsView> {
  const result = await founderRecordCall(ctx, IDENTITY_APPROVAL_POLICY_ROWS, undefined);
  return {
    asOf: new Date().toISOString(),
    policies: partFrom(result, (d) => d.policies, { service: 'svc-identity', forbiddenMessage: forbidden }),
  };
}

export interface StaffView {
  readonly asOf: string;
  readonly staff: Part<readonly StaffEntry[]>;
}

export async function loadStaff(ctx: FounderCallContext): Promise<StaffView> {
  const result = await founderRecordCall(ctx, IDENTITY_STAFF_LIST, undefined);
  return {
    asOf: new Date().toISOString(),
    staff: partFrom(result, (d) => d.staff, { service: 'svc-identity', forbiddenMessage: forbidden }),
  };
}

const WRONG_STATE: ExecuteReply = { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };

function refusedReply(refusal: { code: string | null; message: string; status: number }): ExecuteReply {
  const fromMessage = /^[a-z_]+\.[a-z_.]+$/.test(refusal.message) ? refusal.message : null;
  const code = refusal.code ?? fromMessage ?? codeInText(refusal.message);
  const view = explainRefusal(isKnownCode(code) ? code : null, refusal.status, false);
  return { ok: false, refusal: { ...view, code: code ?? view.code } };
}

export function policySetExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.approval_policy.set') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordCall(ctx, IDENTITY_APPROVAL_POLICY_SET, {
      actionType: request.actionType,
      requiredApprovals: request.requiredApprovals,
      approverAudience: request.approverAudience,
      applier: request.applier,
      maxAgeSeconds: request.maxAgeSeconds,
      expectedVersion: request.expectedVersion,
      ...ids,
    });
    if (result.kind === 'refused') return refusedReply(result.refusal);
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    const entry = result.data.entry;
    if (entry.actionType !== request.actionType || entry.source !== 'console') return WRONG_STATE;
    return {
      ok: true,
      detail:
        entry.state === 'set'
          ? `svc-identity answered: ${entry.actionType} now needs ${entry.policy.requiredApprovals} approver(s) other than the requester, from ${entry.policy.approverAudience}, applied by ${entry.policy.applier}, within ${entry.policy.maxAgeSeconds} s.`
          : `svc-identity answered: the row for ${entry.actionType} is unset (${entry.code}). Nothing of this type can be asked, approved or applied until a whole row is set.`,
    };
  };
}

export function staffInviteExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.staff.invite') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordCall(ctx, IDENTITY_STAFF_INVITE, {
      requestId: request.requestId,
      email: request.email,
      displayName: request.displayName,
      roleIds: [],
      approval: { approvalId: ids.approvalId, operationId: ids.operationId, payloadHash: payloadHashFor(request) },
    });
    if (result.kind === 'refused') return refusedReply(result.refusal);
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    const { staff, mailed } = result.data;
    if (staff.email !== request.email) return WRONG_STATE;
    return {
      ok: true,
      detail: `svc-identity answered: ${staff.displayName} (${staff.email}) is invited. ${
        mailed
          ? 'Their one-time link was handed to the mail service; they set their own password at first connection.'
          : 'The mail service did not take their link (vendor.email is not connected here), so they cannot connect yet.'
      }`,
    };
  };
}
