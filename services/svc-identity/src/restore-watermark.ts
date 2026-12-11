import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import type { RestoreWatermarkRead } from '@intafaced/contracts';

const IDENTITY_SCHEMA = 'identity';

export const WATERMARK_KIND = 'identity.business_rows';

export const OPERATOR_TRAFFIC_TABLES: Readonly<Record<string, string>> = {
  sessions: 'signed-in sessions and their refresh tokens, opened by every sign-in and rotated by every refresh',
  navigator_session_projections: 'a projection of sessions, written with each one',
  founder_session_scope_audit: 'the scopes a founder session was given, written at every founder sign-in',
  auth_attempts: 'failed-attempt counters of signing in',
  auth_flows: 'sign-in ceremonies in progress',
  webauthn_challenges: 'passkey ceremony challenges',
  social_flows: 'social sign-in ceremonies in progress',
  mail_outbox: 'mail waiting to be sent, such as sign-in codes and new-device notices',
  mail_source_attempts: 'per-source sliding-window counters for mail-sending doors',
};

const RESTORE_APPROVAL_PREFIX = 'ops.restore.';
export const APPROVAL_TABLES = ['action_approvals', 'action_approval_votes'] as const;

export function digestCounts(counts: ReadonlyArray<{ table: string; rows: bigint }>): string {
  const lines = [...counts].sort((a, b) => (a.table < b.table ? -1 : 1)).map((c) => `${c.table}=${c.rows}`);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

export async function readIdentityWatermark(
  sql: Sql,
  now: Date = new Date(),
  schema: string = IDENTITY_SCHEMA,
): Promise<RestoreWatermarkRead> {
  const skipped = [...Object.keys(OPERATOR_TRAFFIC_TABLES), ...APPROVAL_TABLES];
  const own = `${RESTORE_APPROVAL_PREFIX}%`;
  const approvals = sql`${sql(schema)}.action_approvals`;
  const votes = sql`${sql(schema)}.action_approval_votes`;
  const counts = await sql<Array<{ t: string; n: string }>>`
    SELECT c.relname AS t,
           (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text AS n
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = ${schema} AND c.relkind = 'r' AND NOT (c.relname = ANY(${skipped}))
    UNION ALL
    SELECT 'action_approvals.' || status, count(*)::text FROM ${approvals} WHERE action_type NOT LIKE ${own} GROUP BY status
    UNION ALL
    SELECT 'action_approval_votes', count(*)::text
      FROM ${votes} v JOIN ${approvals} a ON a.approval_id = v.approval_id WHERE a.action_type NOT LIKE ${own}`;
  const stamped = await sql<Array<{ m: string | null }>>`
    SELECT (xpath('/row/m/text()', query_to_xml(format('SELECT extract(epoch FROM max(%I)) AS m FROM %I.%I', k.column_name, k.table_schema, k.table_name), false, true, '')))[1]::text AS m
      FROM information_schema.columns k
      JOIN information_schema.tables t ON t.table_schema = k.table_schema AND t.table_name = k.table_name AND t.table_type = 'BASE TABLE'
     WHERE k.table_schema = ${schema} AND k.column_name IN ('created_at', 'updated_at') AND NOT (k.table_name = ANY(${skipped}))
    UNION ALL
    SELECT extract(epoch FROM max(greatest(created_at, approved_at, consumed_at)))::text
      FROM ${approvals} WHERE action_type NOT LIKE ${own}
    UNION ALL
    SELECT extract(epoch FROM max(v.approved_at))::text
      FROM ${votes} v JOIN ${approvals} a ON a.approval_id = v.approval_id WHERE a.action_type NOT LIKE ${own}`;
  const rows = counts.map((r) => ({ table: r.t, rows: BigInt(r.n) }));
  const times = stamped.flatMap((r) => (r.m ? [Number(r.m) * 1000] : [])).filter((n) => Number.isFinite(n));
  return {
    service: 'identity',
    kind: WATERMARK_KIND,
    position: rows.reduce((sum, r) => sum + r.rows, 0n).toString(),
    integrity: digestCounts(rows),
    lastWriteAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
    readAt: now.toISOString(),
  };
}
