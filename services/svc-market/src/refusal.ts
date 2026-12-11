import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';

export const marketRefusal: RefusalOf = (err) => {
  if (!(err instanceof TRPCError) || err.code === 'INTERNAL_SERVER_ERROR') return undefined;
  const cause: unknown = err.cause;
  return cause instanceof Error && 'code' in cause && typeof cause.code === 'string' ? { code: cause.code, error: err } : undefined;
};
