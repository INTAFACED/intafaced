import 'server-only';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { handleStep } from '@/lib/desk';
import { moduleDisabledResponse } from '@/lib/modules';
import { DESKS } from './catalog';
import { opsExecute } from './execute';
import { loadCustomerBalances, loadCustomerEntries, loadDesk, loadTransferDetail } from './server';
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

export async function bankTransferGet(request: Request): Promise<Response> {
  const disabled = moduleDisabledResponse(DESKS.bank.module);
  if (disabled) return disabled;
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return Response.json({ error: 'not_same_origin' }, { status: 403, headers: NO_STORE });
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const id = transferIdOf(new URL(request.url).searchParams.get('id'));
  if (id === null) return Response.json({ error: 'transfer_id_invalid' }, { status: 400, headers: NO_STORE });
  return Response.json(await loadTransferDetail(session, id), { headers: NO_STORE });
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
