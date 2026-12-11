import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { explainRefusal } from '@/lib/refusal-copy';
import { handleStep } from '@/lib/desk/step-route';
import { decodeMetadataDelete } from '@/lib/ledger/account-metadata-delete';
import { postTreasury, treasuryStepCheck } from '@/lib/ledger/reconciliation-server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  return handleStep(request, session, {
    kinds: ['ledger.account_metadata.delete'],
    check: (body) => treasuryStepCheck(session.session.userId, body.step),
    async execute(req, ids) {
      if (req.kind !== 'ledger.account_metadata.delete') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
      const answer = await postTreasury(session.session.userId, `/admin/ledger/accounts/${req.accountId}/metadata/delete`, {
        key: req.key,
        reason: req.reason,
        revision: Number(req.version),
        approvalId: ids.approvalId,
        operationId: ids.operationId,
      });
      return decodeMetadataDelete(answer, req.accountId, req.key);
    },
  });
}
