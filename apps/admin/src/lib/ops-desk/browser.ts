import { DESKS } from './catalog';
import { fetchOutcome, isReadOutcome, type OwnFetch } from './own-server';
import type { DeskView, OpsDeskId, ReadOutcome } from './types';
import { isRecord } from '@intafaced/contracts/guards';

export async function fetchDesk(
  deskId: OpsDeskId,
  signal?: AbortSignal,
  sections?: readonly string[],
  filter: Readonly<Record<string, string>> = {},
): Promise<DeskView | null> {
  const parts = [
    ...(sections ?? []).map((s) => `section=${encodeURIComponent(s)}`),
    ...Object.entries(filter).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`),
  ];
  const query = parts.length > 0 ? `?${parts.join('&')}` : '';
  try {
    const res = await fetch(`${DESKS[deskId].endpoint}${query}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isRecord(body) && body.deskId === deskId && typeof body.asOf === 'string' && isRecord(body.reads)
      ? (body as unknown as DeskView)
      : null;
  } catch {
    return null;
  }
}

export async function fetchTransfer(id: string, signal?: AbortSignal): Promise<OwnFetch> {
  return fetchOutcome(`/api/pay-ops/transfer?id=${encodeURIComponent(id)}`, signal);
}

export async function fetchPage(readId: string, cursor: string, signal?: AbortSignal): Promise<OwnFetch> {
  return fetchOutcome(`/api/pay-ops/page?read=${encodeURIComponent(readId)}&cursor=${encodeURIComponent(cursor)}`, signal);
}

export async function fetchCustomerBalances(userId: string, signal?: AbortSignal): Promise<OwnFetch> {
  return fetchOutcome(`/api/bank-ops/customer?user=${encodeURIComponent(userId)}`, signal);
}

export type EntriesFetch =
  { readonly ok: true; readonly entries: ReadOutcome; readonly check: ReadOutcome } | Extract<OwnFetch, { ok: false }>;

export async function fetchCustomerEntries(
  userId: string,
  assetId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<EntriesFetch> {
  const url = `/api/bank-ops/customer?user=${encodeURIComponent(userId)}&asset=${encodeURIComponent(assetId)}${
    cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`
  }`;
  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...(signal ? { signal } : {}) });
  } catch {
    return { ok: false, status: null, code: null };
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok && isRecord(body) && isReadOutcome(body.entries) && isReadOutcome(body.check)) {
    return { ok: true, entries: body.entries, check: body.check };
  }
  const code =
    isRecord(body) && typeof body.error === 'string' ? body.error : isRecord(body) && typeof body.code === 'string' ? body.code : null;
  return { ok: false, status: res.ok ? null : res.status, code };
}
