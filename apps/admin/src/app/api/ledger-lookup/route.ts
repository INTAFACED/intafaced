import { moduleDisabledResponse } from '@/lib/modules';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest } from '@/lib/founder-session';
import { lookupQuery } from '@/lib/ledger-lookup';
import { readLedgerLookup } from '@/lib/ledger/lookup-server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  try {
    const founder = await authorizeAdminRequest(request);
    const params = new URL(request.url).searchParams;
    const keys = [...params.keys()];
    if (keys.length !== 1 || (keys[0] !== 'txId' && keys[0] !== 'businessKey'))
      throw new AdminSessionError('admin.ledger_lookup_input', 400);
    const mode = keys[0];
    const query = lookupQuery(mode, params.get(mode) ?? '');
    if (!query) throw new AdminSessionError('admin.ledger_lookup_input', 400);
    const outcome = await readLedgerLookup(founder, query);
    if (!outcome.ok) return Response.json({ code: outcome.code }, { status: outcome.status, headers: { 'cache-control': 'no-store' } });
    return Response.json(outcome.answer, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
