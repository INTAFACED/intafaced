import type { Sql } from 'postgres';
import { z } from 'zod';
import { securityLogEventSchema, type SecurityLogEvent } from '@intafaced/contracts/identity-security-log-procedures';

const LogRow = securityLogEventSchema
  .omit({ at: true, userAgent: true })
  .extend({ at: z.coerce.date(), user_agent: z.string().nullable() });

export async function readSecurityLog(sql: Sql, userId: string, limit: number): Promise<{ events: SecurityLogEvent[]; more: boolean }> {
  const rows = LogRow.array().parse(
    await sql`
    SELECT id, kind, at, method, subject, user_agent
    FROM (
      SELECT * FROM (
        SELECT DISTINCT ON (s.family_id) 'signed_in:' || s.family_id AS id, 'signed_in' AS kind, s.created_at AS at,
          s.signin_method AS method, NULL::text AS subject, s.user_agent
        FROM sessions s
        WHERE s.user_id = ${userId}
        ORDER BY s.family_id, s.created_at, s.id
      ) first
      WHERE first.user_agent IS NOT NULL OR first.method IS NOT NULL
      UNION ALL
      SELECT 'factor:' || e.id, e.change, e.changed_at, NULL, NULL, NULL FROM security_factor_events e
      WHERE e.user_id = ${userId} AND e.change <> 'api_key_revoked'
      UNION ALL
      SELECT 'key_created:' || k.id, CASE WHEN k.kind = 'agent' THEN 'agent_key_created' ELSE 'api_key_created' END, k.created_at, NULL, k.name, NULL
      FROM api_keys k WHERE k.user_id = ${userId}
      UNION ALL
      SELECT 'key_revoked:' || k.id, CASE WHEN k.kind = 'agent' THEN 'agent_key_revoked' ELSE 'api_key_revoked' END, k.revoked_at, NULL, k.name, NULL
      FROM api_keys k WHERE k.user_id = ${userId} AND k.revoked_at IS NOT NULL
      UNION ALL
      SELECT 'frozen:' || f.id, 'account_frozen', f.since, NULL, NULL, NULL FROM account_self_freezes f WHERE f.user_id = ${userId}
      UNION ALL
      SELECT 'unfrozen:' || f.id, 'account_unfrozen', f.lifted_at, NULL, NULL, NULL
      FROM account_self_freezes f WHERE f.user_id = ${userId} AND f.lifted_at IS NOT NULL
    ) log
    ORDER BY at DESC, id
    LIMIT ${limit + 1}
  `,
  );
  return {
    events: rows.slice(0, limit).map(({ user_agent, at, ...row }) => ({ ...row, at: at.toISOString(), userAgent: user_agent })),
    more: rows.length > limit,
  };
}
