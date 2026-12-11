import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { explainRefusal } from '@/lib/refusal-copy';
import { handleStep } from '@/lib/desk/step-route';
import { acceptExecute, alertWritesParked } from '@/lib/recon-alerts/treasury';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['ops.reconciliation_alert.accept'],
    check: (body) => {
      if (body.step !== 'propose' && body.step !== 'execute') return null;
      if (body.request?.kind === 'ops.reconciliation_alert.accept' && body.request.reason === '')
        return { refusal: explainRefusal('ops.resolve_note_required', 400, false), status: 400 };
      const parked = alertWritesParked(session);
      return parked ? { refusal: parked, status: 409 } : null;
    },
    execute: acceptExecute(session),
  });
}
