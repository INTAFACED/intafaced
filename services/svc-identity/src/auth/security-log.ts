import type { Sql } from 'postgres';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import {
  SECURITY_LOG_KINDS,
  SECURITY_MAIL_CHANGES,
  type IDENTITY_SECURITY_LOG,
} from '@intafaced/contracts/identity-security-log-procedures';
import { z } from 'zod';

type SecurityLog = ProcedureOutput<typeof IDENTITY_SECURITY_LOG>;

const EventRow = z.object({
  kind: z.enum(SECURITY_LOG_KINDS),
  at: z.date(),
  user_agent: z.string().nullable(),
  label: z.string().nullable(),
});
const ChangedRow = z.object({ at: z.date().nullable() });
const MailRow = z.object({ change: z.enum(SECURITY_MAIL_CHANGES), at: z.date() });

export async function securityLog(sql: Sql, userId: string, limit: number): Promise<SecurityLog> {
  const [events, changed, mailed] = await Promise.all([
    sql`
      SELECT kind, at, user_agent, label FROM (
        SELECT 'account_made' AS kind, u.created_at AS at,
          (SELECT user_agent FROM sessions WHERE user_id = u.id AND signed_in_with = 'sign_up' ORDER BY created_at LIMIT 1) AS user_agent,
          NULL::text AS label
        FROM users u WHERE u.id = ${userId}
        UNION ALL
        SELECT 'email_verified', email_verified_at, NULL, NULL FROM users WHERE id = ${userId} AND email_verified_at IS NOT NULL
        UNION ALL
        (SELECT 'signed_in', s.created_at, coalesce(s.user_agent, s.device), s.signed_in_with FROM sessions s
          WHERE s.user_id = ${userId} AND s.signed_in_with IS DISTINCT FROM 'sign_up'
            AND NOT EXISTS (
              SELECT 1 FROM sessions o
              WHERE o.user_id = s.user_id AND o.family_id = s.family_id AND (o.created_at, o.id) < (s.created_at, s.id)
            )
          ORDER BY s.created_at DESC LIMIT ${limit})
        UNION ALL
        SELECT 'api_key_created', created_at, NULL, name FROM api_keys WHERE user_id = ${userId}
        UNION ALL
        SELECT change, changed_at, NULL, NULL FROM security_factor_events WHERE user_id = ${userId} AND change <> 'new_device'
        UNION ALL
        SELECT CASE action WHEN 'set' THEN 'anti_phishing_set' ELSE 'anti_phishing_cleared' END, at, NULL, NULL
          FROM anti_phishing_audit WHERE user_id = ${userId}
        UNION ALL
        SELECT 'account_frozen', since, NULL, NULL FROM account_self_freezes WHERE user_id = ${userId}
        UNION ALL
        SELECT 'account_reactivated', lifted_at, NULL, NULL FROM account_self_freezes WHERE user_id = ${userId} AND lifted_at IS NOT NULL
      ) log
      ORDER BY at DESC, kind
      LIMIT ${limit}
    `,
    sql`
      SELECT max(changed_at) AS at FROM security_factor_events WHERE user_id = ${userId} AND change = 'password_changed'
    `,
    sql`
      SELECT change, sent_at AS at FROM (
        SELECT CASE purpose WHEN 'password-changed' THEN 'password_changed' WHEN 'factor-changed' THEN detail END AS change, sent_at
        FROM mail_outbox WHERE user_id = ${userId} AND status = 'sent' AND sent_at IS NOT NULL
      ) mail
      WHERE change = ANY(${[...SECURITY_MAIL_CHANGES]})
      ORDER BY sent_at DESC LIMIT 1
    `,
  ]);
  const [change] = ChangedRow.array().parse(changed);
  const [mail] = MailRow.array().parse(mailed);
  return {
    events: EventRow.array()
      .parse(events)
      .map((row) => ({ kind: row.kind, at: row.at.toISOString(), userAgent: row.user_agent, label: row.label })),
    passwordChangedAt: change?.at?.toISOString() ?? null,
    lastMail: mail ? { change: mail.change, at: mail.at.toISOString() } : null,
  };
}
