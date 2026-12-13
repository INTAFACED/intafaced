import { moduleDisabledResponse } from '@/lib/modules';
import { readAdminJson } from '@/lib/admin-json';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest, upstreamCodeOf } from '@/lib/founder-session';
import { parseControlList, parseControlView } from '@/lib/ledger/reconciliation';
import { listControlsAsFounder, sendTreasuryControl, treasuryUnconfigured } from '@/lib/ledger/reconciliation-server';
import { defineReconciliationControlInputSchema, updateReconciliationControlInputSchema } from '@intafaced/contracts/ledger-reconciliation';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  try {
    const { session, config } = await authorizeAdminRequest(request);
    const answer = await listControlsAsFounder(session, config);
    if (!answer) throw new AdminSessionError('admin.upstream_unavailable', 503);
    if (answer.status < 200 || answer.status >= 300) {
      const status = answer.status >= 400 && answer.status < 600 ? answer.status : 502;
      return Response.json({ code: upstreamCodeOf(answer.body) ?? `http.${status}` }, { status, headers: NO_STORE });
    }
    const controls = parseControlList(answer.body);
    if (!controls) throw new AdminSessionError('admin.upstream_invalid', 502);
    return Response.json({ controls, readAt: new Date().toISOString(), treasuryParked: treasuryUnconfigured() }, { headers: NO_STORE });
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  try {
    const { session: founder } = await authorizeAdminRequest(request);
    const raw = await readAdminJson(request);
    if (Object.keys(raw).sort().join(',') !== 'action,body' || (raw.action !== 'define' && raw.action !== 'update'))
      throw new AdminSessionError('admin.request_invalid', 400);
    const schema = raw.action === 'define' ? defineReconciliationControlInputSchema : updateReconciliationControlInputSchema;
    const parsed = schema.safeParse(raw.body);
    if (!parsed.success) throw new AdminSessionError('admin.request_invalid', 400, 'edge.invalid_reconciliation_control');
    if ('lifecycle' in parsed.data && parsed.data.lifecycle !== undefined) throw new AdminSessionError('admin.request_invalid', 400);
    const answer = await sendTreasuryControl(founder.userId, raw.action, parsed.data);
    if (!answer.reached) {
      return answer.sent
        ? Response.json({ code: 'admin.upstream_unavailable', changed: 'unknown' }, { status: 502, headers: NO_STORE })
        : Response.json({ code: answer.refusal.code, detail: answer.detail }, { status: answer.status, headers: NO_STORE });
    }
    if (answer.status < 200 || answer.status >= 300) {
      const status = answer.status >= 400 && answer.status < 600 ? answer.status : 502;
      return Response.json({ code: upstreamCodeOf(answer.body) ?? `http.${status}` }, { status, headers: NO_STORE });
    }
    const control = parseControlView(answer.body);
    if (!control) return Response.json({ code: 'admin.upstream_invalid', changed: 'unknown' }, { status: 502, headers: NO_STORE });
    return Response.json({ control }, { headers: NO_STORE });
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
