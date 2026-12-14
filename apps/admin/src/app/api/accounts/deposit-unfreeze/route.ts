import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { depositUnfreezeExecute } from '@/lib/deposit-freezes/server';
import { handleStep } from '@/lib/desk/step-route';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('accounts');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['pay.deposit_address.unfreeze'],
    check: () => null,
    execute: depositUnfreezeExecute(session),
  });
}
