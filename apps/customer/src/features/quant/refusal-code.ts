import type { ApiResult } from '../../shared/api';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export const refusalCode = (result: Failed) => result.code ?? /^([a-z]+\.[a-z_]+) — /.exec(result.message.trim())?.[1] ?? null;
