import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { IDENTITY_LIVE_SIGN_INS } from '@intafaced/contracts/identity-live-sign-ins-procedures';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';

const UserRow = z.object({ id: z.string(), status: z.string() });
const TakenBackRow = z.object({ at: z.date().nullable() });
const SignInRow = z.object({ family_id: z.string(), used_at: z.date() });

async function readLiveSignIns(
  sql: Sql,
  userId: string,
): Promise<{ userId: string; signIns: string[]; usedAt: Record<string, string>; takenBackAt: string | null; frozen: boolean } | null> {
  const asked = IDENTITY_LIVE_SIGN_INS.params.safeParse({ userId });
  if (!asked.success) return null;
  const [user] = UserRow.array().parse(await sql`SELECT id, status FROM users WHERE id = ${asked.data.userId}`);
  if (!user) return null;
  const rows = SignInRow.array().parse(
    await sql`
      SELECT family_id, max(coalesce(active_at, created_at)) AS used_at FROM sessions
      WHERE user_id = ${user.id} AND revoked = false AND expires_at > now()
      GROUP BY family_id
      ORDER BY family_id
    `,
  );
  const [taken] = TakenBackRow.array().parse(
    await sql`
      SELECT greatest(
        (SELECT now() FROM users WHERE id = ${user.id} AND status = 'closed'),
        (SELECT max(changed_at) FROM security_factor_events WHERE user_id = ${user.id} AND change = 'password_changed'),
        (SELECT max(since) FROM account_self_freezes WHERE user_id = ${user.id} AND reason = 'compromise'),
        (SELECT max(used_at) FROM support_recovery_cases WHERE user_id = ${user.id})
      ) AS at`,
  );
  return {
    userId: user.id,
    signIns: rows.map((row) => row.family_id),
    usedAt: Object.fromEntries(rows.map((row) => [row.family_id, row.used_at.toISOString()])),
    takenBackAt: taken?.at?.toISOString() ?? null,
    frozen: user.status === 'frozen',
  };
}

export function registerLiveSignInsRoute(
  app: FastifyInstance,
  deps: {
    readonly sql: Sql;
    readonly internalSecret: string;
    readonly bodyBind: ServiceBodyBindMode | undefined;
    readonly s2s?: IdentityS2s;
  },
): void {
  const callers: readonly string[] = IDENTITY_LIVE_SIGN_INS.access.callers;
  app.get<{ Params: { userId: string } }>(IDENTITY_LIVE_SIGN_INS.path, async (req, reply) => {
    const { service } = serviceOfRequest(req, deps.internalSecret, deps.bodyBind, deps.s2s);
    if (service === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    if (!callers.includes(service))
      return reply.code(403).send({ error: 'live sign-ins are not read by this service', code: 'identity.forbidden' });
    try {
      const live = await readLiveSignIns(deps.sql, req.params.userId);
      return live ?? reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
    } catch {
      return reply.code(503).send({ error: 'live sign-ins unavailable', code: 'identity.live_sign_ins_unavailable' });
    }
  });
}
