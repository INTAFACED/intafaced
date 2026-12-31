import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';

const ms = z.string().regex(/^[1-9]\d{0,14}$/);
const row = z.object({
  observed: ms,
  start: ms.nullable(),
  finish: ms.nullable(),
  state: z.enum(['frozen', 'lifted']).nullable(),
});

/** One snapshot includes short and repeated pauses even if the bank was offline throughout. */
export async function bankFreezes(sql: Sql, userId: string) {
  const rows = row.array().parse(
    await sql`
   WITH owner AS (SELECT id,status,created_at FROM users WHERE id = ${userId}),
   pauses AS (
     SELECT since,lifted_at,state FROM account_self_freezes WHERE user_id IN (SELECT id FROM owner)
     UNION ALL
     SELECT locked_at,
       CASE WHEN state='ended' THEN ended_at WHEN unlocks_at<=statement_timestamp() THEN unlocks_at ELSE ended_at END,
       CASE WHEN state='ended' OR unlocks_at<=statement_timestamp() THEN 'lifted' ELSE 'frozen' END
     FROM account_security_locks WHERE user_id IN (SELECT id FROM owner)
     UNION ALL
     SELECT since,lifted_at,CASE WHEN lifted_at IS NULL THEN 'frozen' ELSE 'lifted' END
     FROM bank_status_pauses WHERE user_id IN (SELECT id FROM owner)
     UNION ALL
     SELECT created_at,NULL,'frozen' FROM owner WHERE status='frozen' AND NOT EXISTS (
       SELECT 1 FROM bank_status_pauses WHERE user_id=owner.id AND lifted_at IS NULL)
   )
   SELECT floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint::text AS observed,
          floor(extract(epoch FROM f.since) * 1000)::bigint::text AS start,
          ceil(extract(epoch FROM f.lifted_at) * 1000)::bigint::text AS finish, f.state
   FROM owner LEFT JOIN pauses f ON true ORDER BY f.since, f.lifted_at`,
  );
  const first = rows[0];
  if (!first) return null;
  const intervals: { sinceMs: string; untilMs: string | null }[] = [];
  for (const r of rows) {
    if (r.state === null && r.start === null && r.finish === null && rows.length === 1) continue;
    if (!r.start || !r.state || (r.state === 'frozen') !== (r.finish === null) || (r.finish && Number(r.finish) < Number(r.start)))
      throw new Error('Inconsistent pause dates');
    if (Number(r.start) > Number(first.observed) || Number(r.finish) > Number(first.observed) + 1) throw new Error('Future pause dates');
    const last = intervals.at(-1);
    if (last && (last.untilMs === null || Number(r.start) <= Number(last.untilMs))) {
      if (!r.finish || (last.untilMs && Number(r.finish) > Number(last.untilMs))) last.untilMs = r.finish;
    } else intervals.push({ sinceMs: r.start, untilMs: r.finish });
  }
  return { userId, observedMs: first.observed, intervals };
}

export function registerBankFreezes(
  app: FastifyInstance,
  deps: {
    internalSecret: string;
    s2s?: IdentityS2s | undefined;
    read: (userId: string) => ReturnType<typeof bankFreezes>;
  },
) {
  app.get<{ Params: { userId: string } }>('/internal/bank-freezes/:userId', async (req, reply) => {
    const { service } = serviceOfRequest(req, deps.internalSecret, 'require', deps.s2s);
    if (!service) return reply.code(401).send({ error: 'service credentials required' });
    if (service !== 'svc-bank') return reply.code(403).send({ error: 'unavailable' });
    const { userId } = req.params;
    const result = z.uuid().safeParse(userId).success ? await deps.read(userId) : null;
    reply.header('cache-control', 'no-store');
    if (!result || result.userId !== userId) return reply.code(404).send({ error: 'unavailable' });
    return result;
  });
}
