import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { panicRevoke, PanicRevokeError } from './auth/panic-revoke.js';
import { RevokeAllApiKeysError, revokeCauseOf } from './auth/revoke-all-api-keys.js';
import { RevokeAllSessionsError } from './auth/revoke-all-sessions.js';

const inlineSchema1 = z.object({ userId: z.string().guid() });
const inlineSchema2 = z.object({
  userId: z.string().guid(),
  keysRevoked: z.number().int(),
  sessionsRevoked: z.number().int(),
});

export function createPanicRevokeRouter(sql: Sql) {
  return router({
    panicRevoke: scopedProcedure('identity:write')
      .input(inlineSchema1)
      .output(inlineSchema2)
      .mutation(async ({ ctx, input }) => {
        try {
          return await panicRevoke(sql, ctx.principal.userId, input.userId, revokeCauseOf(ctx.principal));
        } catch (err) {
          if (err instanceof PanicRevokeError || err instanceof RevokeAllApiKeysError || err instanceof RevokeAllSessionsError) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
          }
          throw err;
        }
      }),
  });
}
