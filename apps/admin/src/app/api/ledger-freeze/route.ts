import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { booksBlocked, readFreeze, sendFreezeWithApproval } from '@/lib/control-plane-client';
import { decodeFreezeExecute } from '@/lib/desk/execute-decode';
import { explainRefusal } from '@/lib/refusal-copy';
import { handleStep } from '@/lib/desk/step-route';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const result = await readFreeze(session.session);
  return Response.json(result, { status: result.ok ? 200 : result.status });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  return handleStep(request, session, {
    kinds: ['ledger.freeze', 'ledger.unfreeze'],
    check: booksBlocked,
    async execute(req, ids) {
      if (req.kind === 'ledger.freeze')
        return decodeFreezeExecute(await sendFreezeWithApproval(session.session, true, req.reason, ids), true);
      if (req.kind === 'ledger.unfreeze')
        return decodeFreezeExecute(await sendFreezeWithApproval(session.session, false, undefined, ids), false);
      return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
    },
  });
}
