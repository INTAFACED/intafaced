import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { IDENTITY_LIVE_SIGN_INS } from '@intafaced/contracts/identity-live-sign-ins-procedures';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';

const UserRow = z.object({ id: z.string() });
const SignInRow = z.object({ family_id: z.string() });

async function readLiveSignIns(sql: Sql, userId: string): Promise<{ userId: string; signIns: string[] } | null> {
  const asked = IDENTITY_LIVE_SIGN_INS.params.safeParse({ userId });
  if (!asked.success) return null;
  const [user] = UserRow.array().parse(await sql`SELECT id FROM users WHERE id = ${asked.data.userId}`);
  if (!user) return null;
  const rows = SignInRow.array().parse(
    await sql`
      SELECT DISTINCT family_id FROM sessions
      WHERE user_id = ${user.id} AND revoked = false AND expires_at > now()
      ORDER BY family_id
    `,
  );
  return { userId: user.id, signIns: rows.map((row) => row.family_id) };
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
      return reply.code(403).send({ error: 'live sign-ins are read by svc-trade only', code: 'identity.forbidden' });
    try {
      const live = await readLiveSignIns(deps.sql, req.params.userId);
      return live ?? reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
    } catch {
      return reply.code(503).send({ error: 'live sign-ins unavailable', code: 'identity.live_sign_ins_unavailable' });
    }
  });
}
