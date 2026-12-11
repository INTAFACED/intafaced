import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { explainRefusal } from '@/lib/refusal-copy';
import { handleStep } from '@/lib/desk/step-route';
import { decodeRunExecute } from '@/lib/ledger/reconciliation-run';
import { sendTreasuryControl, treasuryStepCheck } from '@/lib/ledger/reconciliation-server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  return handleStep(request, session, {
    kinds: ['ledger.reconciliation_control.run'],
    check: (body) => treasuryStepCheck(session.session.userId, body.step),
    async execute(req, ids) {
      if (req.kind !== 'ledger.reconciliation_control.run')
        return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
      const answer = await sendTreasuryControl(session.session.userId, 'run', {
        controlId: req.controlId,
        ...(req.asOf === 'now' ? {} : { asOf: req.asOf, ...(req.margin === 'unset' ? {} : { margin: req.margin }) }),
        reason: req.reason,
        approvalId: ids.approvalId,
        operationId: ids.operationId,
      });
      return decodeRunExecute(answer, req.controlId);
    },
  });
}
