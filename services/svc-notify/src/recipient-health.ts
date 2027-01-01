import type { Sql } from 'postgres';
import type { OutOfAppChannel } from './channels/channel.js';
import { type RecipientState } from '@intafaced/contracts/notify-call-schemas';

export const QUARANTINE_THRESHOLD_UNSET = 'notify.quarantine_threshold_unset' as const;
export const RECIPIENT_UNKNOWN = 'notify.recipient_unknown' as const;
export const RECIPIENT_NOT_QUARANTINED = 'notify.recipient_not_quarantined' as const;
export const RELEASE_REASON_REQUIRED = 'notify.release_reason_required' as const;

export class RecipientHealthError extends Error {
  constructor(
    readonly code: typeof RECIPIENT_UNKNOWN | typeof RECIPIENT_NOT_QUARANTINED | typeof RELEASE_REASON_REQUIRED,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'RecipientHealthError';
  }
}

export interface Quarantine {
  readonly reason: string;
  readonly since: Date;
}

export interface RecipientRow {
  readonly userId: string;
  readonly channel: OutOfAppChannel;
  readonly address: string;
  readonly state: RecipientState;
  readonly consecutiveFailures: number;
  readonly lastFailureAt: Date | null;
  readonly lastFailureCode: string | null;
  readonly quarantinedAt: Date | null;
  readonly quarantineReason: string | null;
}

export type ReleaseResult = { readonly released: true; readonly replayed: boolean };

export interface RecipientHealthStore {
  quarantineOf(userId: string, channel: OutOfAppChannel, address: string): Promise<Quarantine | null>;
  record(input: {
    userId: string;
    channel: OutOfAppChannel;
    address: string;
    ok: boolean;
    code?: string;
    threshold: number | null;
    now: Date;
  }): Promise<{ quarantined: boolean }>;
  list(state: RecipientState, limit: number): Promise<readonly RecipientRow[]>;
  release(input: {
    userId: string;
    channel: OutOfAppChannel;
    actorId: string;
    reason: string;
    reasonId: string;
    now: Date;
  }): Promise<ReleaseResult>;
}

function maskAddress(address: string): string {
  const at = address.indexOf('@');
  if (at > 0) return `${address.slice(0, 1)}***${address.slice(at)}`;
  if (address.length <= 6) return '***';
  return `${address.slice(0, 3)}***${address.slice(-4)}`;
}

export function assertReleaseReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length < 3) throw new RecipientHealthError(RELEASE_REASON_REQUIRED);
  return trimmed;
}

type PgHealth = {
  user_id: string;
  channel: OutOfAppChannel;
  address: string;
  verified_at: Date | null;
  consecutive_failures: number | null;
  last_failure_at: Date | null;
  last_failure_code: string | null;
  quarantined_at: Date | null;
  quarantine_reason: string | null;
  health_address: string | null;
};

export class PostgresRecipientHealthStore implements RecipientHealthStore {
  constructor(private readonly sql: Sql) {}

  async quarantineOf(userId: string, channel: OutOfAppChannel, address: string): Promise<Quarantine | null> {
    const rows = await this.sql<Array<{ quarantined_at: Date; quarantine_reason: string }>>`
      SELECT quarantined_at, quarantine_reason FROM notify.recipient_health
       WHERE user_id = ${userId} AND channel = ${channel} AND address = ${address} AND quarantined_at IS NOT NULL
    `;
    return rows[0] ? { reason: rows[0].quarantine_reason, since: rows[0].quarantined_at } : null;
  }

  async record(input: Parameters<RecipientHealthStore['record']>[0]): Promise<{ quarantined: boolean }> {
    const code = input.code ?? null;
    if (input.ok) {
      const ok = await this.sql<Array<{ quarantined_at: Date | null }>>`
        UPDATE notify.recipient_health SET consecutive_failures = 0, updated_at = now()
         WHERE user_id = ${input.userId} AND channel = ${input.channel} AND address = ${input.address} AND consecutive_failures > 0
        RETURNING quarantined_at
      `;
      return { quarantined: ok[0]?.quarantined_at != null };
    }
    return this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO notify.recipient_health (user_id, channel, address)
        VALUES (${input.userId}, ${input.channel}, ${input.address})
        ON CONFLICT (user_id, channel) DO UPDATE
          SET address = EXCLUDED.address, consecutive_failures = 0, last_failure_at = NULL, last_failure_code = NULL,
              quarantined_at = NULL, quarantine_reason = NULL, updated_at = now()
          WHERE notify.recipient_health.address <> EXCLUDED.address
      `;
      const rows = await tx<Array<{ quarantined_at: Date | null }>>`
        UPDATE notify.recipient_health
           SET consecutive_failures = consecutive_failures + 1,
               last_failure_at = ${input.now},
               last_failure_code = ${code},
               quarantined_at = CASE
                 WHEN quarantined_at IS NULL AND ${input.threshold}::int IS NOT NULL AND consecutive_failures + 1 >= ${input.threshold}::int
                 THEN ${input.now} ELSE quarantined_at END,
               quarantine_reason = CASE
                 WHEN quarantined_at IS NULL AND ${input.threshold}::int IS NOT NULL AND consecutive_failures + 1 >= ${input.threshold}::int
                 THEN 'consecutive_failures:' || (consecutive_failures + 1)::text || ':' || ${code ?? 'unknown'}::text ELSE quarantine_reason END,
               updated_at = now()
         WHERE user_id = ${input.userId} AND channel = ${input.channel}
        RETURNING quarantined_at
      `;
      return { quarantined: rows[0]?.quarantined_at != null };
    });
  }

  async list(state: RecipientState, limit: number): Promise<readonly RecipientRow[]> {
    const cond =
      state === 'quarantined'
        ? this.sql`h.quarantined_at IS NOT NULL`
        : state === 'active'
          ? this.sql`h.quarantined_at IS NULL AND t.verified_at IS NOT NULL`
          : this.sql`h.quarantined_at IS NULL AND t.verified_at IS NULL`;
    const rows = await this.sql<PgHealth[]>`
      SELECT t.user_id, t.channel, t.address, t.verified_at, h.consecutive_failures, h.last_failure_at, h.last_failure_code,
             h.quarantined_at, h.quarantine_reason, h.address AS health_address
        FROM notify.channel_targets t
        LEFT JOIN notify.recipient_health h
          ON h.user_id = t.user_id AND h.channel = t.channel AND h.address = t.address
       WHERE ${cond}
       ORDER BY h.quarantined_at DESC NULLS LAST, t.user_id ASC, t.channel ASC
       LIMIT ${limit}
    `;
    return rows.map((r) => ({
      userId: r.user_id,
      channel: r.channel,
      address: maskAddress(r.address),
      state: r.quarantined_at ? 'quarantined' : r.verified_at ? 'active' : 'unconfirmed',
      consecutiveFailures: r.consecutive_failures ?? 0,
      lastFailureAt: r.last_failure_at,
      lastFailureCode: r.last_failure_code,
      quarantinedAt: r.quarantined_at,
      quarantineReason: r.quarantine_reason,
    }));
  }

  async release(input: Parameters<RecipientHealthStore['release']>[0]): Promise<ReleaseResult> {
    return this.sql.begin(async (tx) => {
      const row = await tx<Array<{ quarantined_at: Date | null; quarantine_reason: string | null }>>`
        SELECT quarantined_at, quarantine_reason FROM notify.recipient_health
         WHERE user_id = ${input.userId} AND channel = ${input.channel}
         FOR UPDATE
      `;
      const prior = await tx<Array<{ id: string }>>`
        SELECT id FROM notify.recipient_release_audit
         WHERE user_id = ${input.userId} AND channel = ${input.channel} AND reason_id = ${input.reasonId}
      `;
      if (prior.length > 0) return { released: true as const, replayed: true };
      if (row.length === 0) throw new RecipientHealthError(RECIPIENT_UNKNOWN);
      if (!row[0]!.quarantined_at || !row[0]!.quarantine_reason) throw new RecipientHealthError(RECIPIENT_NOT_QUARANTINED);
      await tx`
        INSERT INTO notify.recipient_release_audit (user_id, channel, actor_id, reason, reason_id, quarantine_reason, released_at)
        VALUES (${input.userId}, ${input.channel}, ${input.actorId}, ${input.reason}, ${input.reasonId}, ${row[0]!.quarantine_reason}, ${input.now})
      `;
      await tx`
        UPDATE notify.recipient_health
           SET quarantined_at = NULL, quarantine_reason = NULL, consecutive_failures = 0, updated_at = now()
         WHERE user_id = ${input.userId} AND channel = ${input.channel}
      `;
      return { released: true as const, replayed: false };
    });
  }
}
export { type RecipientState };
