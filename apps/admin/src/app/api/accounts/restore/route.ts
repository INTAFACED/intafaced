import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { restoreExecute } from '@/lib/accounts/restore';
import { handleStep } from '@/lib/desk/step-route';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('accounts');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, { kinds: ['identity.account.unfreeze'], check: () => null, execute: restoreExecute(session) });
}
