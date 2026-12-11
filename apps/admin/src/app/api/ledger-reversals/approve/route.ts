import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { handleStep } from '@/lib/desk/step-route';
import { reversalExecute, reversalWritesParked } from '@/lib/ledger-reversals';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['ops.ledger.reverse'],
    check: (body) => {
      if (body.step !== 'propose' && body.step !== 'execute') return null;
      const parked = reversalWritesParked(session);
      return parked ? { refusal: parked, status: 409 } : null;
    },
    execute: reversalExecute(session),
  });
}
