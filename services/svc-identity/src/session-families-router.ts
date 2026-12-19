import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { syncNavigatorSessionClosed } from './agents/navigator-session-projection-sync.js';
import { IDENTITY_REVOKE_SESSION_FAMILY } from '@intafaced/contracts/identity-revoke-session-family-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';
import { IDENTITY_REVOKE_OTHER_SESSIONS } from '@intafaced/contracts/identity-revoke-other-sessions-procedures';

export const SESSION_CURRENT_USE_LOGOUT = 'auth.session_current' as const;

async function callerFamily(sql: Sql, userId: string, sessionId: string): Promise<string> {
  const [row] = await sql<Array<{ family_id: string }>>`SELECT family_id FROM sessions WHERE id = ${sessionId} AND user_id = ${userId}`;
  if (!row) throw new TRPCError({ code: 'FORBIDDEN', message: 'Sign in on a device to manage your other devices' });
  return row.family_id;
}

async function closeNavigatorRows(sql: Sql, ids: readonly string[]): Promise<void> {
  await Promise.all(ids.map((id) => syncNavigatorSessionClosed(sql, id)));
}

export function createSessionFamiliesRouter(sql: Sql) {
  return router({
    revokeOtherSessions: mountRecord(
      IDENTITY_REVOKE_OTHER_SESSIONS,
      async ({ ctx }) => {
        const own = await callerFamily(sql, ctx.principal.userId, ctx.principal.sid);
        const ended = await sql<Array<{ id: string; family_id: string }>>`
          UPDATE sessions SET revoked = true
          WHERE user_id = ${ctx.principal.userId} AND revoked = false AND family_id <> ${own}
          RETURNING id, family_id
        `;
        await closeNavigatorRows(
          sql,
          ended.map((row) => row.id),
        );
        return { revokedFamilies: new Set(ended.map((row) => row.family_id)).size };
      },
      codedRefusal,
    ),

    revokeSessionFamily: mountRecord(
      IDENTITY_REVOKE_SESSION_FAMILY,
      async ({ ctx, input }) => {
        const own = await callerFamily(sql, ctx.principal.userId, ctx.principal.sid);
        if (input.familyId === own) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: `This is the device you are using. Sign out instead. [${SESSION_CURRENT_USE_LOGOUT}]`,
          });
        }
        const [known] = await sql`SELECT 1 FROM sessions WHERE user_id = ${ctx.principal.userId} AND family_id = ${input.familyId} LIMIT 1`;
        if (!known) throw new TRPCError({ code: 'NOT_FOUND', message: 'auth.not_found' });
        const ended = await sql<Array<{ id: string }>>`
          UPDATE sessions SET revoked = true
          WHERE user_id = ${ctx.principal.userId} AND family_id = ${input.familyId} AND revoked = false
          RETURNING id
        `;
        await closeNavigatorRows(
          sql,
          ended.map((row) => row.id),
        );
        return { familyId: input.familyId, revoked: ended.length > 0 };
      },
      codedRefusal,
    ),
  });
}
