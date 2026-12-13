import 'server-only';
import { type ExecuteFn, explainRefusal, failureRefusal, type FounderCallContext, founderRecordRead } from '@/lib/desk';
import { readOpenedDocument } from './document';
import { IDENTITY_KYC_GET_DOCUMENT } from '@intafaced/contracts/identity-kyc-procedures';

const OPEN_TIMEOUT_MS = 30_000;

export function kycDocumentOpenExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    if (request.kind !== 'identity.kyc_document.open') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    const result = await founderRecordRead(
      ctx,
      IDENTITY_KYC_GET_DOCUMENT,
      { documentId: request.documentId, approvalId: ids.approvalId, operationId: ids.operationId },
      readOpenedDocument,
      { timeoutMs: OPEN_TIMEOUT_MS },
    );
    if (result.kind !== 'ok') return failureRefusal('svc-identity', 'identity', result);
    const document = result.data;
    if (document.id !== request.documentId) return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
    return {
      ok: true,
      detail: `Identity opened document ${document.id} (${document.contentType}, ${document.byteLength} bytes) for you, once. The approval that names you as the requester is now spent.`,
      document,
    };
  };
}
