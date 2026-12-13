import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { listSessions, ListSessionsError, SessionsListLimitUnsetError } from './auth/list-sessions.js';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

export function createListSessionsRouter(sql: Sql) {
  return router({
    listSessions: mountRecord(
      IDENTITY_LIST_SESSIONS,
      async ({ ctx, input }) => {
        if (ctx.principal.userId !== input.userId) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'You can list only your own sessions' });
        }
        try {
          const out = await listSessions(sql, input.userId, input.limit, { cursor: input.cursor, currentSessionId: ctx.principal.sid });
          return {
            userId: out.userId,
            sessions: out.sessions.map((s) => ({
              ...s,
              createdAt: s.createdAt.toISOString(),
              lastUsedAt: s.lastUsedAt.toISOString(),
            })),
            nextCursor: out.nextCursor,
          };
        } catch (err) {
          if (err instanceof SessionsListLimitUnsetError) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `${err.message} [${err.code}]`, cause: err });
          }
          if (err instanceof ListSessionsError) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
          }
          throw err;
        }
      },
      codedRefusal,
    ),
  });
}
