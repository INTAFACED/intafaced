import { adminBffSession } from '@/lib/admin-bff-gate';
import { handleStep } from '@/lib/desk/step-route';
import { moduleDisabledResponse } from '@/lib/modules';
import { restoreExecute } from '@/lib/restore/execute';
import { restoreWritesParked } from '@/lib/restore/treasury';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['ops.restore.record', 'ops.restore.finalize'],
    check: (body) => {
      if (body.step !== 'propose' && body.step !== 'execute') return null;
      const parked = restoreWritesParked(session);
      return parked ? { refusal: parked, status: parked.code === 'admin.ledger_unconfigured' ? 503 : 409 } : null;
    },
    execute: restoreExecute(session),
  });
}
