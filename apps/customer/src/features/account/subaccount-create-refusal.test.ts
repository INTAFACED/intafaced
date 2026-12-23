import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../shared/api';
import { isCreateRefusal } from './subaccount-guards';

const refused = (code: string, status: number, reason = 'error'): ApiResult<unknown> =>
  ({ ok: false, reason, message: code, code, status }) as ApiResult<unknown>;

describe('sub-account create refusals', () => {
  it('keeps every other answer unconfirmed', () => {
    expect(isCreateRefusal(refused('auth.sub_account_cap_unset', 200))).toBe(false);
    expect(isCreateRefusal(refused('constructor', 403, 'forbidden'))).toBe(false);
    expect(isCreateRefusal(refused('auth.something_else', 412))).toBe(false);
    expect(isCreateRefusal(refused('auth.sub_account_cap_unset', 502, 'uncertain'))).toBe(false);
    expect(isCreateRefusal(refused('auth.sub_account_limit', 403, 'uncertain'))).toBe(false);
    expect(isCreateRefusal({ ok: false, reason: 'error', message: 'x', status: 412 } as ApiResult<unknown>)).toBe(false);
    expect(isCreateRefusal({ ok: true, data: { id: 'x' } } as ApiResult<unknown>)).toBe(false);
  });
});
