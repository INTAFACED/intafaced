import type { Context } from '@intafaced/contracts';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';

export const codedRefusal: RefusalOf = (err) => {
  if (!(err instanceof TRPCError)) return undefined;
  const cause: unknown = err.cause;
  const code: unknown = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' ? { code, error: err } : undefined;
};

export function signedInUser(ctx: Context): string {
  if (ctx.principal === null || ctx.principal === undefined)
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
  return ctx.principal.userId;
}
