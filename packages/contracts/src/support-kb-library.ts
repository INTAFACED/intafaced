import { z } from 'zod';

export const SUPPORT_KB_LIBRARY_NAME_MAX = 120;
export const SUPPORT_KB_LIBRARY_POSITION_MAX = 10_000;
export const SUPPORT_KB_LIBRARY_REASON_MAX = 500;

const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

const name = z.string().trim().min(1).max(SUPPORT_KB_LIBRARY_NAME_MAX);
const position = z.number().int().min(0).max(SUPPORT_KB_LIBRARY_POSITION_MAX);
const reason = z.string().trim().min(1).max(SUPPORT_KB_LIBRARY_REASON_MAX);
