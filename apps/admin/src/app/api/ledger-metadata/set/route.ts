import { moduleDisabledResponse } from '@/lib/modules';
import { readAdminJson } from '@/lib/admin-json';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest, upstreamCodeOf } from '@/lib/founder-session';
import { isAccountId, metadataSetBody, parseMetadataWrite } from '@/lib/ledger/account-metadata';
import { postTreasury } from '@/lib/ledger/reconciliation-server';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  try {
    const { session } = await authorizeAdminRequest(request);
    const raw = await readAdminJson(request);
    if (Object.keys(raw).sort().join(',') !== 'accountId,body' || !isAccountId(raw.accountId))
      throw new AdminSessionError('admin.request_invalid', 400);
    const body = metadataSetBody(raw.body);
    if (!body) throw new AdminSessionError('admin.request_invalid', 400, 'ledger.account_metadata_invalid');
    const answer = await postTreasury(session.userId, `/admin/ledger/accounts/${raw.accountId}/metadata/set`, body);
    if (!answer.reached) {
      return answer.sent
        ? Response.json({ code: 'admin.upstream_unavailable', changed: 'unknown' }, { status: 502, headers: NO_STORE })
        : Response.json({ code: answer.refusal.code, detail: answer.detail }, { status: answer.status, headers: NO_STORE });
    }
    if (answer.status < 200 || answer.status >= 300) {
      const status = answer.status >= 400 && answer.status < 600 ? answer.status : 502;
      return Response.json({ code: upstreamCodeOf(answer.body) ?? `http.${status}` }, { status, headers: NO_STORE });
    }
    const change = parseMetadataWrite(answer.body, raw.accountId);
    if (!change || change.action !== 'set' || change.key !== body.key)
      return Response.json({ code: 'admin.upstream_invalid', changed: 'unknown' }, { status: 502, headers: NO_STORE });
    return Response.json({ change }, { headers: NO_STORE });
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
