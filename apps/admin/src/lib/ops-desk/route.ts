import 'server-only';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { readAdminJson } from '@/lib/admin-json';
import { explainRefusal, handleStep, refusalResponse, stepResponse } from '@/lib/desk';
import { AdminSessionError, adminSessionErrorResponse } from '@/lib/founder-session';
import { moduleDisabledResponse } from '@/lib/modules';
import { DESKS, readSpecFor } from './catalog';
import { readDirectRequest } from './direct-model';
import { runDirect } from './direct';
import { opsExecute } from './execute';
import { loadCustomerBalances, loadCustomerEntries, loadDesk, loadDisputeFile, loadPage, loadTransferDetail } from './server';
import { transferIdOf } from '@/lib/transfer-id';
import type { OpsDeskId } from './types';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function deskGet(request: Request, deskId: OpsDeskId): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS[deskId].module);
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const sections = params.getAll('section');
  const filter = Object.fromEntries([...params].filter(([k]) => k !== 'section'));
  return Response.json(await loadDesk(session, deskId, new Date(), sections.length > 0 ? sections : undefined, filter), {
    headers: NO_STORE,
  });
}

export async function deskPost(request: Request, deskId: OpsDeskId, kinds: readonly string[]): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS[deskId].module);
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, { kinds, check: () => null, execute: opsExecute(session) });
}

export async function deskDirectPost(request: Request, deskId: OpsDeskId): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS[deskId].module);
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  let raw: Record<string, unknown>;
  try {
    raw = await readAdminJson(request);
  } catch (error) {
    return adminSessionErrorResponse(error instanceof AdminSessionError ? error : new AdminSessionError('admin.json_required', 400));
  }
  const body = readDirectRequest(raw);
  if (body === null) return refusalResponse('execute', explainRefusal('admin.request_invalid', 400, false), 400);
  const reply = await runDirect(session, body);
  console.warn(
    JSON.stringify({
      audit: 'admin.desk.direct',
      at: new Date().toISOString(),
      founder: session.session.userId,
      action: body.action,
      target: body.disputeId,
      ok: reply.ok,
      code: reply.ok ? null : reply.refusal.code,
      changed: reply.ok ? 'yes' : reply.refusal.changed,
    }),
  );
  return stepResponse(
    reply.ok ? { ok: true, step: 'execute', detail: reply.detail } : { ok: false, step: 'execute', refusal: reply.refusal },
  );
}

export async function disputeRulingGet(request: Request): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS.p2p.module);
  if (disabled) return disabled;
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return Response.json({ error: 'not_same_origin' }, { status: 403, headers: NO_STORE });
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const tradeId = new URL(request.url).searchParams.get('trade') ?? '';
  if (!CUSTOMER_ID.test(tradeId)) return Response.json({ error: 'trade_id_invalid' }, { status: 400, headers: NO_STORE });
  return Response.json(await loadDisputeFile(session, tradeId), { headers: NO_STORE });
}

const PAGE_CURSOR = /^[A-Za-z0-9_-]{1,512}$/;

export async function payTransferGet(request: Request): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS.pay.module);
  if (disabled) return disabled;
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return Response.json({ error: 'not_same_origin' }, { status: 403, headers: NO_STORE });
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const id = transferIdOf(new URL(request.url).searchParams.get('id'));
  if (id === null) return Response.json({ error: 'transfer_id_invalid' }, { status: 400, headers: NO_STORE });
  return Response.json(await loadTransferDetail(session, id), { headers: NO_STORE });
}

export async function payPageGet(request: Request): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS.pay.module);
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const cursor = params.get('cursor') ?? '';
  const readId = params.get('read') ?? '';
  const spec = readSpecFor('pay', readId);
  if (!PAGE_CURSOR.test(cursor) || spec === undefined || spec.cursorKey === undefined) {
    return Response.json({ error: 'page_invalid' }, { status: 400, headers: NO_STORE });
  }
  const outcome = await loadPage(session, 'pay', readId, cursor);
  return Response.json(outcome, { headers: NO_STORE });
}

const CUSTOMER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COIN_ID = /^[A-Za-z0-9._-]{1,16}$/;
const ENTRIES_CURSOR = /^[A-Za-z0-9_-]{1,16}$/;

export async function bankCustomerGet(request: Request): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS.bank.module);
  if (disabled) return disabled;
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return Response.json({ error: 'not_same_origin' }, { status: 403, headers: NO_STORE });
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const user = params.get('user')?.trim() ?? '';
  const asset = params.get('asset');
  const cursor = params.get('cursor');
  if (
    !CUSTOMER_ID.test(user) ||
    (asset !== null && !COIN_ID.test(asset)) ||
    (cursor !== null && (asset === null || !ENTRIES_CURSOR.test(cursor)))
  ) {
    return Response.json({ error: 'customer_request_invalid' }, { status: 400, headers: NO_STORE });
  }
  if (asset === null) return Response.json(await loadCustomerBalances(session, user), { headers: NO_STORE });
  return Response.json(await loadCustomerEntries(session, user, asset, cursor), { headers: NO_STORE });
}
