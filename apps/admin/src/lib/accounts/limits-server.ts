import 'server-only';
import { randomUUID } from 'node:crypto';
import { type AccountLimitResult } from '@intafaced/contracts';
import {
  type DeskRequest,
  type ExecuteFn,
  type ExecuteReply,
  explainRefusal,
  failureRefusal,
  type FounderCallContext,
  type FounderCallResult,
  founderRecordCall,
} from '@/lib/desk';
import { limitsReply } from './limits';
import { IDENTITY_ACCOUNT_CONTROLS_LIMITS_SET } from '@intafaced/contracts/identity-account-controls-procedures';

type LimitRequest = Extract<DeskRequest, { kind: 'identity.account.limit_override' }>;

const NO_STORE = { 'cache-control': 'no-store' } as const;

function limitRaiseReply(request: LimitRequest, result: AccountLimitResult): ExecuteReply {
  if (result.userId !== request.userId || result.rail !== request.rail || result.assetId !== request.assetId || result.action !== 'set')
    return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
  if (result.outcome === 'changed') return { ok: true, detail: limitsReply(result).text };
  return { ok: false, refusal: explainRefusal(result.code, 409, false) };
}

export function limitsExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.account.limit_override')
      return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordCall(ctx, IDENTITY_ACCOUNT_CONTROLS_LIMITS_SET, {
      requestId: randomUUID(),
      userId: request.userId,
      rail: request.rail,
      assetId: request.assetId,
      perTx: request.perTx,
      rolling24h: request.rolling24h,
      expiresAt: request.expiresAt,
      reason: request.reason,
      expectedVersion: request.version,
      approvalId: ids.approvalId,
    });
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    return limitRaiseReply(request, result.data);
  };
}

export function limitsAnswer(result: FounderCallResult<AccountLimitResult>, userId: string): Response {
  if (result.kind !== 'ok') {
    const failed = failureRefusal('svc-identity', 'identity', result);
    const refusal = failed.ok ? null : failed.refusal;
    return Response.json(
      {
        ok: false,
        text: refusal ? `${refusal.title}. ${refusal.body}${refusal.code ? ` (${refusal.code})` : ''}` : 'Identity did not answer.',
      },
      { status: 502, headers: NO_STORE },
    );
  }
  if (result.data.userId !== userId)
    return Response.json(
      { ok: false, text: 'Identity answered for another customer. Read the account again.' },
      { status: 502, headers: NO_STORE },
    );
  const reply = limitsReply(result.data);
  return Response.json({ ...reply, outcome: result.data.outcome }, { status: reply.ok ? 200 : 409, headers: NO_STORE });
}
