import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffGate, adminBffSession } from '@/lib/admin-bff-gate';
import { readFreeze, sendFreezeWithApproval } from '@/lib/control-plane-client';
import { decodeFreezeExecute } from '@/lib/desk/execute-decode';
import { explainRefusal } from '@/lib/refusal-copy';
import { handleStep } from '@/lib/desk/step-route';
import { treasuryStepCheck } from '@/lib/ledger/reconciliation-server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const gate = await adminBffGate(request);
  if (gate) return gate;
  const result = await readFreeze();
  return Response.json(result, { status: result.ok ? 200 : result.status });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  return handleStep(request, session, {
    kinds: ['ledger.freeze', 'ledger.unfreeze'],
    check: (body) => treasuryStepCheck(session.session.userId, body.step),
    async execute(req, ids) {
      if (req.kind === 'ledger.freeze')
        return decodeFreezeExecute(await sendFreezeWithApproval(session.session.userId, true, req.reason, ids), true);
      if (req.kind === 'ledger.unfreeze')
        return decodeFreezeExecute(await sendFreezeWithApproval(session.session.userId, false, undefined, ids), false);
      return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    },
  });
}
