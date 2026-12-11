import { expect } from 'vitest';
import type { ApiResult } from '../../../../../shared/api';
import type { Resource } from '../../../../../shared/resource';

export type Refusal = Extract<ApiResult<never>, { ok: false }>;
const refusal = (code: string, status: number, reason: Refusal['reason'] = 'forbidden'): Refusal => ({
  ok: false,
  reason,
  message: code,
  code,
  status,
});
export const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
export const failed = (code: string, status: number, reason: Refusal['reason'] = 'forbidden'): Resource<never> => ({
  status: 'failed',
  failure: refusal(code, status, reason),
});
export const noop = () => undefined;
export const plain = (out: string) => expect(out).not.toMatch(/pay\.[a-z_]+/);
