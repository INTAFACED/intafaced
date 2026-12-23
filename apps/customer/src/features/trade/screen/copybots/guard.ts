import { z } from 'zod';
import type { ApiResult } from '../../../../shared/api';
import { markerSchema } from './guard-stored';

export type Marker = z.infer<typeof markerSchema>;
export type Failure = Extract<ApiResult<unknown>, { ok: false }>;
export type Identity = { kind: 'convert' | 'rfq' | 'position' | 'algo' | 'copy' | 'grid'; id: string; symbol: string; operation?: string };

export const newRequestKey = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const failed = (code: string): Failure => ({ ok: false, reason: 'error', message: '', code });
