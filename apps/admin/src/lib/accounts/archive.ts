import 'server-only';
import { randomUUID } from 'node:crypto';
import { type AccountArchiveResult } from '@intafaced/contracts';
import {
  type DeskRequest,
  type ExecuteFn,
  type ExecuteReply,
  explainRefusal,
  failureRefusal,
  type FounderCallContext,
  founderRecordCall,
} from '@/lib/desk';
import { IDENTITY_ACCOUNT_CONTROLS_ARCHIVE } from '@intafaced/contracts/identity-account-controls-procedures';

type ArchiveRequest = Extract<DeskRequest, { kind: 'identity.account.archive' }>;

function archiveReply(request: ArchiveRequest, result: AccountArchiveResult): ExecuteReply {
  if (result.userId !== request.userId || result.reasonCode !== request.reasonCode)
    return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
  if (result.outcome === 'changed')
    return {
      ok: true,
      detail: `Identity archived ${request.userId} at version ${result.after.version}, approved by ${result.approverUserId.slice(0, 8)}. The record is read-only from now on.`,
    };
  return { ok: false, refusal: explainRefusal(result.code, 409, false) };
}

export function archiveExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.account.archive') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordCall(ctx, IDENTITY_ACCOUNT_CONTROLS_ARCHIVE, {
      requestId: randomUUID(),
      userId: request.userId,
      reasonCode: request.reasonCode,
      reason: request.reason,
      expectedVersion: request.version,
      approvalId: ids.approvalId,
    });
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    return archiveReply(request, result.data);
  };
}
