import { expect } from 'vitest';
import type { ApiResult } from '../../../../../shared/api';
import type { Resource } from '../../../../../shared/resource';

export type Refusal = Extract<ApiResult<never>, { ok: false }>;
export const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
export const noop = () => undefined;
export const plain = (out: string) => expect(out).not.toMatch(/pay\.[a-z_]+/);
