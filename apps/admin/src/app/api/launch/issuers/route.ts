import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { handleStep } from '@/lib/desk/step-route';
import { launchLensExecute } from '@/lib/launch-issuers/server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('launch');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['token.launch.issuer.set', 'token.launch.event.create', 'token.launch.event.move'],
    check: () => null,
    execute: launchLensExecute(session),
  });
}
