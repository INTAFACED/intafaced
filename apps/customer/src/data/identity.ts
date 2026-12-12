import {
  HANDLE_LOOKUP_RATE_LIMITED,
  IDENTITY_ME,
  IDENTITY_QR_MINE,
  IDENTITY_QR_RESOLVE,
  IDENTITY_USERS_PAYEE_CARD,
  IDENTITY_USERS_RESOLVE_HANDLE,
} from '@intafaced/contracts/identity-handles';
import { IDENTITY_RECIPIENTS_LIST } from '@intafaced/contracts/identity-recipients-procedures';
import type { ApiClient, ApiResult } from '../shared/api';

export const handleNamed = (reply: object): boolean => !('handle' in reply) || reply.handle !== '';

const HANDLE_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

export type MeOutcome =
  | { kind: 'ok'; userId: string; handle: string; emailVerified?: boolean; createdAt?: string }
  | { kind: 'unavailable' }
  | { kind: 'failed' };

export type ResolveOutcome =
  | { kind: 'found'; userId: string; handle: string; self: boolean }
  | { kind: 'notFound' }
  | { kind: 'rateLimited' }
  | { kind: 'unavailable' }
  | { kind: 'failed' };

export function cleanHandle(raw: string): string | null {
  const bare = raw.trim().replace(/^@/, '');
  return HANDLE_PATTERN.test(bare) ? bare : null;
}

function procedureMissing(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return result.reason === 'not_mounted' || result.reason === 'not_supported' || result.status === 404 || result.status === 501;
}

export async function fetchMe(api: ApiClient, signal?: AbortSignal): Promise<MeOutcome> {
  const result = await api.call(IDENTITY_ME, undefined, { signal, accept: handleNamed });
  if (result.ok) {
    return {
      kind: 'ok',
      userId: result.data.userId,
      handle: result.data.handle,
      ...(result.data.emailVerified === undefined ? {} : { emailVerified: result.data.emailVerified }),
      ...(result.data.createdAt === undefined ? {} : { createdAt: result.data.createdAt }),
    };
  }
  return procedureMissing(result) ? { kind: 'unavailable' } : { kind: 'failed' };
}

export async function resolveHandle(api: ApiClient, handle: string, signal?: AbortSignal): Promise<ResolveOutcome> {
  const clean = cleanHandle(handle);
  if (clean === null) return { kind: 'notFound' };
  const result = await api.call(IDENTITY_USERS_RESOLVE_HANDLE, { handle: clean }, { signal, accept: handleNamed });
  if (!result.ok) {
    if (result.status === 429 || result.code === HANDLE_LOOKUP_RATE_LIMITED) return { kind: 'rateLimited' };
    return procedureMissing(result) ? { kind: 'unavailable' } : { kind: 'failed' };
  }
  if (!result.data.found) return { kind: 'notFound' };
  if (result.data.handle.toLowerCase() !== clean.toLowerCase()) return { kind: 'failed' };
  return { kind: 'found', userId: result.data.userId, handle: result.data.handle, self: result.data.self };
}

export type PayeeCardOutcome = { kind: 'ok'; name: string | null; memberSince: string } | { kind: 'none' };

export async function fetchPayeeCard(api: ApiClient, userId: string, signal?: AbortSignal): Promise<PayeeCardOutcome> {
  const result = await api.call(IDENTITY_USERS_PAYEE_CARD, { userId }, { signal });
  if (!result.ok || !result.data.found) return { kind: 'none' };
  const name = result.data.name?.trim() ? result.data.name.trim() : null;
  return { kind: 'ok', name, memberSince: result.data.memberSince };
}

export type SavedRecipientsOutcome = { kind: 'ok'; handles: string[] } | { kind: 'failed' };

export async function fetchSavedRecipients(api: ApiClient, signal?: AbortSignal): Promise<SavedRecipientsOutcome> {
  const result = await api.call(
    IDENTITY_RECIPIENTS_LIST,
    { limit: 100 },
    { signal, accept: (rows) => rows.every((row) => row.handle !== '') },
  );
  return result.ok ? { kind: 'ok', handles: result.data.map((row) => row.handle) } : { kind: 'failed' };
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PAY_QR_KEY_UNSET = 'identity.qr_key_unset';
const PAY_QR_INVALID = 'identity.qr_invalid';
const PAY_QR_PAYEE_UNAVAILABLE = 'identity.qr_payee_unavailable';

export type PayQrOutcome = { kind: 'ok'; payload: string } | { kind: 'unset' } | { kind: 'failed' };

export type PayQrResolveOutcome =
  | { kind: 'found'; userId: string; handle: string; self: boolean }
  | { kind: 'invalid' }
  | { kind: 'payeeUnavailable' }
  | { kind: 'unset' }
  | { kind: 'failed' };

export async function fetchMyPayQr(api: ApiClient, signal?: AbortSignal): Promise<PayQrOutcome> {
  const result = await api.call(IDENTITY_QR_MINE, undefined, { signal, accept: (reply) => reply.payload !== '' });
  if (result.ok) return { kind: 'ok', payload: result.data.payload };
  return result.code === PAY_QR_KEY_UNSET ? { kind: 'unset' } : { kind: 'failed' };
}

export async function resolvePayQr(api: ApiClient, payload: string, signal?: AbortSignal): Promise<PayQrResolveOutcome> {
  const result = await api.call(
    IDENTITY_QR_RESOLVE,
    { payload },
    { signal, accept: (reply) => GUID.test(reply.userId) && handleNamed(reply) },
  );
  if (result.ok) return { kind: 'found', ...result.data };
  if (result.code === PAY_QR_INVALID) return { kind: 'invalid' };
  if (result.code === PAY_QR_PAYEE_UNAVAILABLE) return { kind: 'payeeUnavailable' };
  return result.code === PAY_QR_KEY_UNSET ? { kind: 'unset' } : { kind: 'failed' };
}
