import 'server-only';
import { randomUUID } from 'node:crypto';
import { type AccountControlResult } from '@intafaced/contracts';
import {
  type DeskRequest,
  type ExecuteFn,
  type ExecuteReply,
  explainRefusal,
  failureRefusal,
  type FounderCallContext,
  founderRecordCall,
} from '@/lib/desk';
import { IDENTITY_ACCOUNT_CONTROLS_CHANGE } from '@intafaced/contracts/identity-account-controls-procedures';

function restoreReply(request: Extract<DeskRequest, { kind: 'identity.account.unfreeze' }>, result: AccountControlResult): ExecuteReply {
  if (result.target.area !== 'identity' || result.target.userId !== request.userId || result.action !== 'restore')
    return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
  if (result.outcome === 'changed' && !result.after.restricted)
    return {
      ok: true,
      detail: `Identity lifted the freeze on ${request.userId} at version ${result.after.version}${result.approverUserId ? `, approved by ${result.approverUserId.slice(0, 8)}` : ''}.`,
    };
  if (result.outcome === 'noop' && !result.after.restricted)
    return { ok: true, detail: `Identity answered that ${request.userId} was not frozen, so nothing changed.` };
  if (result.outcome === 'refused' || result.outcome === 'conflict') return { ok: false, refusal: explainRefusal(result.code, 409, false) };
  return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
}

export function restoreExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.account.unfreeze') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordCall(ctx, IDENTITY_ACCOUNT_CONTROLS_CHANGE, {
      requestId: randomUUID(),
      target: { area: 'identity', userId: request.userId },
      action: 'restore',
      reason: request.reason,
      expectedVersion: request.version,
      approvalId: ids.approvalId,
    });
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    return restoreReply(request, result.data);
  };
}
