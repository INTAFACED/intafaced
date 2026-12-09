import { expect } from 'vitest';
import type { ApiResult } from '../../../../../shared/api';
import type { Resource } from '../../../../../shared/resource';

// Helpers for the account tests. Everything built with them is TEST DATA: no real person, business or amount.
export type Refusal = Extract<ApiResult<never>, { ok: false }>;
export const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
export const noop = () => undefined;
/** No service code may reach a reader. */
export const plain = (out: string) => expect(out).not.toMatch(/pay\.[a-z_]+/);
