import type { ApiResult } from '../../../../shared/api';
import { paymentsCopy } from './copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function neverRan(result: ApiResult<unknown>): result is Failed {
  if (result.ok) return false;
  if (result.code?.startsWith('pay.')) return false;
  return (
    result.reason === 'not_mounted' ||
    result.reason === 'not_supported' ||
    result.status === 404 ||
    result.code === 'NOT_FOUND' ||
    /no procedure/i.test(result.message)
  );
}

export function definite<T>(result: ApiResult<T>): ApiResult<T> {
  if (!neverRan(result)) return result;
  return { ok: false, reason: 'not_supported', code: 'portal.local', message: paymentsCopy.t('notAvailableNow'), status: result.status };
}
