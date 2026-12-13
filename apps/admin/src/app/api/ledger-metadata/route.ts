import { moduleDisabledResponse } from '@/lib/modules';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest } from '@/lib/founder-session';
import { isAccountId } from '@/lib/ledger/account-metadata';
import { readAccountMetadataAsFounder } from '@/lib/ledger/account-metadata-server';
import { treasuryUnconfigured } from '@/lib/ledger/reconciliation-server';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  try {
    const founder = await authorizeAdminRequest(request);
    const ids = new URL(request.url).searchParams.getAll('accountId');
    if (ids.length !== 1 || !isAccountId(ids[0])) throw new AdminSessionError('admin.ledger_desk_input', 400);
    const outcome = await readAccountMetadataAsFounder(founder, ids[0]);
    if (!outcome.ok) return Response.json({ code: outcome.code }, { status: outcome.status, headers: NO_STORE });
    return Response.json({ metadata: outcome.metadata, treasuryParked: treasuryUnconfigured() }, { headers: NO_STORE });
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
