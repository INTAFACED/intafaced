import { TRPCError } from '@trpc/server';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { OpsError } from './codes.js';

export const opsRefusal: RefusalOf = (err) =>
  err instanceof TRPCError && err.cause instanceof OpsError ? { code: err.cause.code, error: err } : undefined;
