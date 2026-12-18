import type { ApiResult } from '../../shared/api';
import { canTryAgain, RAW_CODE } from '../../shared/failure-words';

function takeLinkToken(name: 'token' | 'access'): string {
  const value = new URLSearchParams(location.hash.replace(/^#/, '')).get(name)?.trim() ?? '';
  if (location.hash) history.replaceState(history.state, '', location.pathname);
  return value;
}

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function keptToken(name: 'token' | 'access', slot: string): string {
  const fromLink = takeLinkToken(name);
  try {
    if (fromLink) sessionStorage.setItem(slot, fromLink);
    return fromLink || (sessionStorage.getItem(slot) ?? '');
  } catch {
    return fromLink;
  }
}

export function refusalCode(refusal: Refusal): string | null {
  const named = /\b(?:support|guest)(?:\.[a-z0-9_]+)+|\bvendor\.email\b/.exec(refusal.message)?.[0];
  return named ?? refusal.code ?? null;
}

export type GuestRefusalWords =
  | { kind: 'not-connected'; code: 'vendor.email' }
  | { kind: 'sentence'; code: string | null; key: 'rateLimited' | 'deliveryUnknown' | 'categoryUnknown' | 'fraudUnset' }
  | { kind: 'sentence'; code: string | null; key: 'unset'; setting: string }
  | { kind: 'failed'; code: string | null; key: GuestFailedKey; retry: boolean };

export type GuestFailedKey = 'failed' | 'readFailed' | 'openFailed';

export function guestRefusalWords(refusal: Refusal, failed: GuestFailedKey = 'failed'): GuestRefusalWords {
  const code = refusalCode(refusal);
  if (code === 'vendor.email') return { kind: 'not-connected', code };
  const unset = /support\.guest_(link_ttl|rate_limit|retention|address_key)_unset/.exec(code ?? '');
  if (code === 'support.guest_rate_limited') return { kind: 'sentence', code, key: 'rateLimited' };
  if (unset) return { kind: 'sentence', code, key: 'unset', setting: (/SUPPORT_GUEST_[A-Z_]+/.exec(refusal.message)?.[0] ?? code)! };
  if (code === 'support.guest_delivery_unknown') return { kind: 'sentence', code, key: 'deliveryUnknown' };
  if (code === 'support.category_unknown') return { kind: 'sentence', code, key: 'categoryUnknown' };
  if (code === 'support.fraud_route_unset' || code === 'support.fraud_route_missing') return { kind: 'sentence', code, key: 'fraudUnset' };
  const asRead = failed === 'readFailed' && refusal.reason === 'uncertain' ? { ...refusal, reason: 'error' as const } : refusal;
  return { kind: 'failed', code: code && RAW_CODE.test(code) ? code : null, key: failed, retry: canTryAgain(asRead) };
}
