import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { PayGuardRefusal } from './seams/guards.js';

export const payRefusal: RefusalOf = (err) =>
  err instanceof TRPCError && err.cause instanceof PayGuardRefusal ? { code: err.cause.code, error: err } : undefined;
