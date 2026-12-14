import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { revokeAllSessions, RevokeAllSessionsError } from './auth/revoke-all-sessions.js';

const inlineSchema1 = z.object({ userId: z.string().guid() });
const inlineSchema2 = z.object({ userId: z.string().guid(), revoked: z.number().int() });

export function createSessionRevokeAllRouter(sql: Sql) {
  return router({
    revokeAllSessions: scopedProcedure('identity:write')
      .input(inlineSchema1)
      .output(inlineSchema2)
      .mutation(async ({ ctx, input }) => {
        try {
          return await revokeAllSessions(sql, ctx.principal.userId, input.userId);
        } catch (err) {
          if (err instanceof RevokeAllSessionsError) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
          }
          throw err;
        }
      }),
  });
}
