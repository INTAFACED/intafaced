import { adminBffSession } from '@/lib/admin-bff-gate';
import { readAdminJson } from '@/lib/admin-json';
import type { FounderCallFailure } from '@/lib/desk/founder-call';
import { AdminSessionError, adminSessionErrorResponse } from '@/lib/founder-session';
import { moduleDisabledResponse } from '@/lib/modules';
import { isTicketId, readActionRequest, type SupportActionRequest } from '@/lib/support/model';
import { explainSupportFailure } from '@/lib/support/refusal';
import { loadQueue, loadTicket, runSupportAction } from '@/lib/support/server';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

const INVALID = {
  ok: false,
  refusal: {
    title: 'That request was not accepted',
    body: 'It did not name a known action with valid fields, so nothing was sent.',
    next: 'Check the fields and try again.',
    code: 'admin.request_invalid',
    changed: 'no',
  },
} as const;

function statusOf(failure: FounderCallFailure<unknown>): number {
  if (failure.kind === 'forbidden') return failure.refusal.status === 401 ? 401 : 403;
  if (failure.kind === 'refused') return 409;
  return 502;
}

function summaryOf(request: SupportActionRequest, data: unknown): string {
  if (request.action === 'reply') return 'svc-support recorded your reply on the ticket.';
  const d = data as Record<string, unknown>;
  return `svc-support says the ticket is now ${String(d.status)}.`;
}

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('support');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  if (url.searchParams.get('view') === 'ticket') {
    const id = url.searchParams.get('id');
    if (!isTicketId(id)) return Response.json({ code: 'admin.support_ticket_id' }, { status: 400, headers: NO_STORE });
    return Response.json(await loadTicket(session, id), { headers: NO_STORE });
  }
  return Response.json(await loadQueue(session), { headers: NO_STORE });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('support');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  let raw: Record<string, unknown>;
  try {
    raw = await readAdminJson(request);
  } catch (error) {
    return adminSessionErrorResponse(error instanceof AdminSessionError ? error : new AdminSessionError('admin.json_required', 400));
  }
  const action = readActionRequest(raw);
  if (!action) return Response.json(INVALID, { status: 400, headers: NO_STORE });

  const result = await runSupportAction(session, action);
  console.warn(
    JSON.stringify({
      audit: `admin.support_${action.action}`,
      at: new Date().toISOString(),
      founder: session.session.userId,
      target: action.ticketId,
      outcome: result.kind,
    }),
  );
  if (result.kind !== 'ok') {
    return Response.json({ ok: false, refusal: explainSupportFailure(result) }, { status: statusOf(result), headers: NO_STORE });
  }
  return Response.json({ ok: true, action: action.action, summary: summaryOf(action, result.data) }, { headers: NO_STORE });
}
