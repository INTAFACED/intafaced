import { adminBffSession } from '@/lib/admin-bff-gate';
import { handleStep } from '@/lib/desk/step-route';
import { identityKeysExecute, loadKeys } from '@/lib/identity-ops/keys-server';
import { moduleDisabledResponse } from '@/lib/modules';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('identity-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return Response.json(await loadKeys(session), { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('identity-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['identity.auth_key.rotate', 'identity.auth_key.remove_old'],
    check: () => null,
    execute: identityKeysExecute(session),
  });
}
