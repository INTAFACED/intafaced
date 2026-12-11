import { z } from 'zod';
import type { RefusalDetails, Refusals } from './refusals.js';

export function blankAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema.optional());
}

export function requireSetting<T, C extends string>(
  value: T | null | undefined,
  refusals: Refusals<C>,
  code: C,
  message?: string,
  details?: RefusalDetails,
): T {
  if (value === null || value === undefined) refusals.refuse(code, message ?? `${code}: the owner has not set this value`, details);
  return value;
}

export function requireOwned<R, C extends string>(
  row: R | null | undefined,
  ownerOf: (row: R) => string,
  caller: { readonly userId: string },
  refusals: Refusals<C>,
  notFound: C,
): R {
  if (row === null || row === undefined || ownerOf(row) !== caller.userId) refusals.refuse(notFound);
  return row;
}
