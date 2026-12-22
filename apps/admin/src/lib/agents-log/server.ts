import 'server-only';
import { type FounderCallContext, type FounderCallResult, founderRecordRead } from '@/lib/desk';
import { type CustomerReference } from './model';
import { IDENTITY_ACCOUNT_DIRECTORY_SEARCH } from '@intafaced/contracts/identity-account-directory-procedures';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const nullableString = (v: unknown): boolean => v === null || isString(v);

interface SearchPage {
  readonly rows: readonly { readonly id: string; readonly handle: string | null }[];
  readonly nextCursor: string | null;
}

function parseSearchPage(raw: unknown): SearchPage | null {
  if (!isObject(raw) || !Array.isArray(raw.rows)) return null;
  const rows: { id: string; handle: string | null }[] = [];
  for (const row of raw.rows) {
    if (!isObject(row) || !isString(row.id) || !nullableString(row.handle ?? null)) return null;
    rows.push({ id: row.id, handle: (row.handle as string | null | undefined) ?? null });
  }
  const next = raw.nextCursor ?? null;
  return isString(next) || next === null ? { rows, nextCursor: next } : null;
}

const MAX_PAGES = 5;

export type Resolved =
  { readonly kind: 'ok'; readonly userId: string } | { readonly kind: 'refused'; readonly code: string; readonly status: number };

export async function resolveCustomer(ctx: FounderCallContext, ref: CustomerReference): Promise<Resolved> {
  if (ref.kind === 'id') return { kind: 'ok', userId: ref.value };
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result: FounderCallResult<SearchPage> = await founderRecordRead(
      ctx,
      IDENTITY_ACCOUNT_DIRECTORY_SEARCH,
      { handle: ref.value, ...(cursor ? { cursor } : {}) },
      parseSearchPage,
    );
    if (result.kind !== 'ok') return refusalOf(result);
    const exact = result.data.rows.find((row) => row.handle?.toLowerCase() === ref.value.toLowerCase());
    if (exact) return { kind: 'ok', userId: exact.id };
    cursor = result.data.nextCursor;
    if (!cursor) return { kind: 'refused', code: 'admin.agents_log_customer_not_found', status: 404 };
  }
  return { kind: 'refused', code: 'admin.agents_log_handle_too_common', status: 409 };
}

export function refusalOf(result: Exclude<FounderCallResult<unknown>, { kind: 'ok' }>): { kind: 'refused'; code: string; status: number } {
  switch (result.kind) {
    case 'forbidden':
      return { kind: 'refused', code: result.refusal.code ?? 'admin.forbidden', status: result.refusal.status };
    case 'refused':
      return { kind: 'refused', code: result.refusal.code ?? result.refusal.message, status: result.refusal.status };
    case 'not_built':
      return { kind: 'refused', code: 'admin.not_built', status: 501 };
    case 'unavailable':
      return { kind: 'refused', code: 'admin.upstream_unavailable', status: 503 };
    case 'invalid':
      return { kind: 'refused', code: 'admin.upstream_invalid', status: 502 };
  }
}
