import 'server-only';
import { type ExecuteFn, explainRefusal, failureRefusal, type FounderCallContext, founderRecordRead } from '@/lib/desk';
import { readSelfie } from './selfie';
import { IDENTITY_KYC_SELFIE_DECIDE } from '@intafaced/contracts/identity-kyc-procedures';

export function kycSelfieDecideExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.kyc_selfie.decide') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordRead(
      ctx,
      IDENTITY_KYC_SELFIE_DECIDE,
      { selfieId: request.selfieId, decision: request.decision, approvalId: ids.approvalId, operationId: ids.operationId },
      readSelfie,
    );
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    const selfie = result.data;
    if (selfie.id !== request.selfieId || selfie.status !== request.decision)
      return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
    return {
      ok: true,
      detail: `Identity recorded selfie ${selfie.id} as ${selfie.status}${selfie.decidedAt ? ` at ${selfie.decidedAt}` : ''}.`,
    };
  };
}
